import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { randomUUID } from 'node:crypto';

import { loadSkills } from '@earendil-works/pi-coding-agent';
import type { GithubSkillDiscoveryMode, WireJson } from '@pialo/contracts';
import { skillImportSlug } from '@pialo/contracts';

import { resolveGitBinary } from '../git/service.js';
import { isRecord, isString } from '../shared/object-guards.js';
import { PiHostError } from './errors.js';

const CLONE_TIMEOUT_MS = 45_000;
const CHECKOUT_TIMEOUT_MS = 45_000;
const LS_REMOTE_TIMEOUT_MS = 15_000;
const LS_TREE_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 512 * 1024;
const MAX_SKILL_DOCUMENT_BYTES = 128 * 1024;
const MAX_MARKETPLACE_PLUGINS = 256;
export const MAX_GITHUB_SKILL_CANDIDATES = 128;
const WORKSPACE_PREFIX = 'pialo-gh-skill-';
const WORKSPACE_ORPHAN_AGE_MS = 60 * 60 * 1000;

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const REF_PATTERN = /^[A-Za-z0-9._/-]+$/;
const PINNED_COMMIT_PATTERN = /^[A-Fa-f0-9]{40}$/;
const UNSAFE_PROTOCOL_PATTERN = /^(?:git@|ssh:|git:|file:|ftp:)/i;

const ISOLATED_CONFIG_ARGS: readonly string[] = [
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.symlinks=false',
  '-c', 'core.askPass=',
  '-c', 'protocol.allow=never',
  '-c', 'protocol.https.allow=always',
  '-c', 'submodule.recurse=false',
  '-c', 'credential.helper=',
];

const ISOLATED_ENV = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_LFS_SKIP_SMUDGE: '1',
  GIT_ASKPASS: '',
  SSH_ASKPASS: '',
  GIT_SSH_COMMAND: 'false',
} as const;

const INHERITED_ENV_KEYS: readonly string[] = [
  'PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'SystemRoot', 'SystemDrive', 'windir', 'PATHEXT', 'ComSpec', 'USERPROFILE', 'APPDATA',
  'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA',
];

function isolatedEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of INHERITED_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) environment[key] = value;
  }
  return { ...environment, ...ISOLATED_ENV };
}

export interface ParsedGithubSkillSource {
  repository: string;
  ref: string | null;
  subpath: string | null;
  cloneUrl: string;
  treeRefSegments: readonly string[] | null;
}

export interface GithubTransportPolicy {
  cloneUrlFor: (repository: string) => string;
  configArgs?: readonly string[];
}

export const PUBLIC_GITHUB_TRANSPORT: GithubTransportPolicy = {
  cloneUrlFor: (repository) => `https://github.com/${repository}.git`,
};

export interface GithubScanCandidate {
  repoPath: string;
  name: string;
  description: string;
  pluginName?: string;
  slug: string;
  alreadyExists: boolean;
}

export interface GithubSkillWorkspace {
  repository: string;
  ref: string;
  commit: string;
  subpath: string | null;
  discoveryMode: GithubSkillDiscoveryMode;
  warnings: string[];
  truncated: boolean;
  totalCount: number;
  tempDir: string;
  candidates: GithubScanCandidate[];
}

interface TreeEntry {
  mode: string;
  path: string;
}

interface DiscoveredSkill {
  skillPath: string;
  pluginName?: string;
}

class GitCommandError extends Error {
  readonly exitCode: string;
  readonly output: string;
  readonly timedOut: boolean;

  constructor(message: string, exitCode: string, output: string, timedOut: boolean) {
    super(message);
    this.name = 'GitCommandError';
    this.exitCode = exitCode;
    this.output = output;
    this.timedOut = timedOut;
  }
}

function fail(message: string): never {
  throw new PiHostError('INVALID_PARAMS', message);
}

function assertOwner(owner: string): void {
  if (!OWNER_PATTERN.test(owner)) fail('The GitHub owner is not valid.');
}

function assertRepo(repo: string): string {
  const name = repo.endsWith('.git') ? repo.slice(0, -4) : repo;
  if (!REPO_PATTERN.test(name) || name === '.' || name === '..') fail('The GitHub repository name is not valid.');
  return name;
}

function assertRef(ref: string): void {
  if (ref.length === 0 || ref.length > 128) fail('The branch or tag name is not valid.');
  if (!REF_PATTERN.test(ref) || /^[./-]/.test(ref)) fail('The branch or tag name is not valid.');
  if (ref.includes('..') || ref.includes('//') || ref.includes('@{') || ref.includes('\\')) {
    fail('The branch or tag name is not valid.');
  }
  if (ref.endsWith('/') || ref.endsWith('.') || ref.endsWith('.lock')) fail('The branch or tag name is not valid.');
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function assertSubpath(subpath: string): string {
  if (subpath.includes('\\') || hasControlCharacter(subpath)) fail('The repository path is not valid.');
  for (const segment of subpath.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') fail('The repository path is not valid.');
  }
  return subpath;
}

function assertCloneUrl(owner: string, repo: string): string {
  const cloneUrl = `https://github.com/${owner}/${repo}.git`;
  const url = new URL(cloneUrl);
  const valid = url.protocol === 'https:'
    && url.hostname === 'github.com'
    && url.username === ''
    && url.password === ''
    && url.search === ''
    && url.hash === ''
    && url.pathname === `/${owner}/${repo}.git`;
  if (!valid) fail('The GitHub repository address is not valid.');
  return cloneUrl;
}

interface RepositoryParts {
  owner: string;
  repo: string;
  repository: string;
}

function splitRepository(rawRepository: string): RepositoryParts {
  const segments = rawRepository.split('/');
  if (segments.length !== 2) fail('The GitHub repository address is not valid.');
  const owner = segments[0] ?? '';
  const repo = assertRepo(segments[1] ?? '');
  assertOwner(owner);
  return { owner, repo, repository: `${owner}/${repo}` };
}

export function parsePublicGithubSkillSource(rawInput: string): ParsedGithubSkillSource {
  const input = rawInput.trim();
  if (input === '') fail('Enter a GitHub repository such as owner/repo.');
  if (UNSAFE_PROTOCOL_PATTERN.test(input)) {
    fail('Only public https://github.com repositories are supported.');
  }

  if (!input.includes('://')) {
    const separator = input.search(/[#@]/);
    const address = separator === -1 ? input : input.slice(0, separator);
    const ref = separator === -1 ? null : input.slice(separator + 1);
    const { owner, repo, repository } = splitRepository(address);
    const cloneUrl = assertCloneUrl(owner, repo);
    if (ref !== null) {
      if (ref === '') fail('The branch or tag name is not valid.');
      assertRef(ref);
    }
    return { repository, ref: ref === null ? null : ref, subpath: null, cloneUrl, treeRefSegments: null };
  }

  if (/%2e/i.test(input)) fail('The GitHub repository address is not valid.');
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    fail('The GitHub repository address is not valid.');
  }
  if (url.protocol !== 'https:') fail('Only public https://github.com repositories are supported.');
  const hostname = url.hostname.toLowerCase();
  if (hostname !== 'github.com' && hostname !== 'www.github.com') {
    fail('Only public repositories on github.com are supported.');
  }
  if (url.username !== '' || url.password !== '' || url.search !== '') {
    fail('The GitHub repository address is not valid.');
  }
  const hashRef = url.hash.startsWith('#') ? url.hash.slice(1) : '';

  const pathWithoutLeading = url.pathname.startsWith('/') ? url.pathname.slice(1) : url.pathname;
  const trimmedPath = pathWithoutLeading.endsWith('/') ? pathWithoutLeading.slice(0, -1) : pathWithoutLeading;
  const segments = trimmedPath === '' ? [] : trimmedPath.split('/');
  if (segments.some((segment) => segment === '')) fail('The GitHub repository address is not valid.');
  const owner = segments[0] ?? '';
  const rawRepo = segments[1] ?? '';
  const repo = assertRepo(rawRepo);
  assertOwner(owner);
  const rest = segments.slice(2);
  const repository = `${owner}/${repo}`;
  const cloneUrl = assertCloneUrl(owner, repo);

  if (rest.length === 0) {
    if (hashRef !== '') {
      assertRef(hashRef);
      return { repository, ref: hashRef, subpath: null, cloneUrl, treeRefSegments: null };
    }
    return { repository, ref: null, subpath: null, cloneUrl, treeRefSegments: null };
  }
  if (hashRef !== '') fail('The GitHub repository address is not valid.');

  const kind = rest[0];
  const refSegments = rest.slice(1);
  if (kind === 'tree') {
    if (refSegments.length === 0) fail('The GitHub address must name a branch or tag.');
    assertRef(refSegments[0] ?? '');
    const subpath = refSegments.slice(1).join('/');
    return {
      repository,
      ref: refSegments[0] ?? '',
      subpath: subpath === '' ? null : assertSubpath(subpath),
      cloneUrl,
      treeRefSegments: refSegments,
    };
  }
  if (kind === 'blob') {
    if (refSegments.length < 2 || refSegments[refSegments.length - 1] !== 'SKILL.md') {
      fail('A GitHub file address must point at a SKILL.md file.');
    }
    assertRef(refSegments[0] ?? '');
    const subpath = refSegments.slice(1, -1).join('/');
    return {
      repository,
      ref: refSegments[0] ?? '',
      subpath: subpath === '' ? null : assertSubpath(subpath),
      cloneUrl,
      treeRefSegments: refSegments.slice(0, -1),
    };
  }
  fail('The GitHub address must point at a repository, a tree, or a SKILL.md file.');
}

function execGit(
  command: string,
  args: readonly string[],
  options: { cwd?: string; timeoutMs: number },
): Promise<{ stdout: string; stderr: string }> {
  const baseOptions = {
    env: isolatedEnvironment(),
    timeout: options.timeoutMs,
    maxBuffer: MAX_OUTPUT_BYTES,
    encoding: 'utf8' as const,
    windowsHide: true,
  };
  const spawnOptions = options.cwd === undefined
    ? baseOptions
    : { ...baseOptions, cwd: options.cwd };
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      spawnOptions,
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ stdout, stderr });
          return;
        }
        const exitCode = isRecord(error) && isString(error.code) ? error.code : '';
        const timedOut = (isRecord(error) && error.killed === true) || exitCode === 'ETIMEDOUT';
        reject(new GitCommandError(error.message, exitCode, stderr, timedOut));
      },
    );
  });
}

function gitBinary(): string {
  try {
    return resolveGitBinary();
  } catch {
    throw new PiHostError('INVALID_PARAMS', 'git is not installed on this machine, so GitHub skills cannot be imported.');
  }
}

function gitArguments(policy: GithubTransportPolicy, args: readonly string[]): string[] {
  return [...ISOLATED_CONFIG_ARGS, ...(policy.configArgs ?? []), ...args];
}

async function runGit(
  policy: GithubTransportPolicy,
  args: readonly string[],
  options: { cwd?: string; timeoutMs: number },
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execGit(gitBinary(), gitArguments(policy, args), options);
  } catch (error) {
    if (error instanceof GitCommandError) throw error;
    throw new PiHostError('INVALID_PARAMS', errorMessage(error));
  }
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function gitFailureMessage(error: GitCommandError): string {
  if (error.exitCode === 'ENOENT') return 'git is not installed on this machine, so GitHub skills cannot be imported.';
  if (error.timedOut) return 'The GitHub request timed out. Try again in a moment.';
  const text = error.output.toLowerCase();
  if (
    text.includes("couldn't find remote ref")
    || text.includes('unknown revision')
    || (text.includes('remote branch') && text.includes('not found'))
  ) {
    return 'The branch or tag was not found in this repository.';
  }
  if (
    text.includes('authentication failed')
    || text.includes('could not read username')
    || text.includes('permission denied')
    || /returned error: 40[13]/.test(text)
  ) {
    return 'GitHub refused the request. Only public repositories are supported.';
  }
  if (
    text.includes('repository not found')
    || text.includes('does not appear to be a git repository')
    || /returned error: 404/.test(text)
  ) {
    return 'The repository was not found. Only public GitHub repositories are supported.';
  }
  if (text.includes('could not resolve host') || text.includes('unable to access') || text.includes('network')) {
    return 'The GitHub repository could not be reached.';
  }
  const firstLine = error.output.split('\n').map((line) => line.trim()).find((line) => line !== '');
  return firstLine === undefined ? 'The git command failed.' : `The git command failed: ${firstLine}`;
}

async function gitOrFail(
  policy: GithubTransportPolicy,
  args: readonly string[],
  options: { cwd?: string; timeoutMs: number },
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await runGit(policy, args, options);
  } catch (error) {
    if (error instanceof GitCommandError) throw new PiHostError('INVALID_PARAMS', gitFailureMessage(error));
    throw error;
  }
}

function isFilterUnsupported(error: GitCommandError): boolean {
  const text = error.output.toLowerCase();
  return text.includes('filter') && (text.includes('unknown option') || text.includes('not supported'));
}

function isMissingRef(error: GitCommandError): boolean {
  const text = error.output.toLowerCase();
  return text.includes("couldn't find remote ref")
    || text.includes('remote branch')
    || text.includes('unknown revision');
}

function createWorkspaceDirectory(): string {
  const tempDir = path.join(os.tmpdir(), `${WORKSPACE_PREFIX}${randomUUID()}`);
  fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
  return tempDir;
}

export function removeGithubWorkspace(tempDir: string): void {
  fs.rmSync(tempDir, { recursive: true, force: true });
}

export function sweepStaleGithubWorkspaces(now = Date.now()): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(os.tmpdir());
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.startsWith(WORKSPACE_PREFIX)) continue;
    const target = path.join(os.tmpdir(), entry);
    try {
      const stat = fs.lstatSync(target);
      if (!stat.isDirectory() || now - stat.mtimeMs < WORKSPACE_ORPHAN_AGE_MS) continue;
    } catch {
      continue;
    }
    removeGithubWorkspace(target);
  }
}

async function cloneRepository(input: {
  policy: GithubTransportPolicy;
  cloneUrl: string;
  ref: string | null;
  tempDir: string;
}): Promise<void> {
  const args = (filter: boolean): string[] => [
    'clone',
    '--depth', '1',
    ...(filter ? ['--filter=blob:none'] : []),
    '--no-checkout',
    ...(input.ref === null || input.ref === 'HEAD' ? [] : ['--branch', input.ref]),
    '--', input.cloneUrl, input.tempDir,
  ];
  try {
    await runGit(input.policy, args(true), { timeoutMs: CLONE_TIMEOUT_MS });
  } catch (error) {
    removeGithubWorkspace(input.tempDir);
    fs.mkdirSync(input.tempDir, { recursive: true, mode: 0o700 });
    if (error instanceof GitCommandError && isFilterUnsupported(error)) {
      await runGit(input.policy, args(false), { timeoutMs: CLONE_TIMEOUT_MS });
      return;
    }
    throw error;
  }
}

async function resolveRefWithSlashes(input: {
  policy: GithubTransportPolicy;
  cloneUrl: string;
  segments: readonly string[];
}): Promise<{ ref: string; subpath: string | null } | null> {
  let output: string;
  try {
    const result = await runGit(input.policy, ['ls-remote', '--heads', '--tags', '--', input.cloneUrl], {
      timeoutMs: LS_REMOTE_TIMEOUT_MS,
    });
    output = result.stdout;
  } catch {
    return null;
  }
  const references = new Set<string>();
  for (const line of output.split('\n')) {
    const [sha, name] = line.split('\t');
    if (sha === undefined || name === undefined || name.endsWith('^{}')) continue;
    if (name.startsWith('refs/heads/')) references.add(name.slice('refs/heads/'.length));
    else if (name.startsWith('refs/tags/')) references.add(name.slice('refs/tags/'.length));
  }
  for (let length = input.segments.length; length >= 1; length -= 1) {
    const candidate = input.segments.slice(0, length).join('/');
    if (!references.has(candidate)) continue;
    const subpath = input.segments.slice(length).join('/');
    return { ref: candidate, subpath: subpath === '' ? null : subpath };
  }
  return null;
}

function parseTree(stdout: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const chunk of stdout.split('\0')) {
    if (chunk === '') continue;
    const tab = chunk.indexOf('\t');
    if (tab < 0) continue;
    const meta = chunk.slice(0, tab).split(' ');
    const filePath = chunk.slice(tab + 1);
    if (filePath === '') continue;
    entries.push({ mode: meta[0] ?? '', path: filePath });
  }
  return entries;
}

function isRegularFileMode(mode: string): boolean {
  return mode === '100644' || mode === '100755';
}

function joinInsideRoot(root: string, ...parts: readonly string[]): string | null {
  const segments = [root, ...parts].flatMap((part) => part.split('/')).filter((part) => part !== '' && part !== '.');
  if (segments.some((segment) => segment === '..' || segment.includes('\\'))) return null;
  return segments.join('/');
}

function isInsideRoot(root: string, target: string): boolean {
  if (target === '') return root === '';
  if (root === '') return true;
  return target === root || target.startsWith(`${root}/`);
}

function skillFilesForRoot(files: ReadonlySet<string>, root: string): string[] {
  const direct = root === '' ? 'SKILL.md' : `${root}/SKILL.md`;
  const results: string[] = [];
  if (files.has(direct)) results.push(direct);
  const skillsPrefix = root === '' ? 'skills/' : `${root}/skills/`;
  for (const file of files) {
    if (file.startsWith(skillsPrefix) && file.endsWith('/SKILL.md')) results.push(file);
  }
  return results;
}

function skillFilesUnder(files: ReadonlySet<string>, root: string): string[] {
  const direct = root === '' ? 'SKILL.md' : `${root}/SKILL.md`;
  const prefix = root === '' ? '' : `${root}/`;
  const results: string[] = [];
  if (files.has(direct)) results.push(direct);
  for (const file of files) {
    if (file !== direct && file.startsWith(prefix) && file.endsWith('/SKILL.md')) results.push(file);
  }
  return results;
}

function declaredSkillRoots(value: WireJson | undefined): string[] {
  if (isString(value)) return value.trim() === '' ? [] : [value.trim()];
  if (!Array.isArray(value)) return [];
  return value.filter(isString).map((entry) => entry.trim()).filter((entry) => entry !== '');
}

interface ManifestDiscovery {
  skills: DiscoveredSkill[];
  warnings: string[];
}

async function discoverFromMarketplace(input: {
  policy: GithubTransportPolicy;
  tempDir: string;
  searchRoot: string;
  manifestPath: string;
  files: ReadonlySet<string>;
}): Promise<ManifestDiscovery | null> {
  const warnings: string[] = [];
  await checkoutPaths(input.policy, input.tempDir, [input.manifestPath]);
  const absolute = path.join(input.tempDir, ...input.manifestPath.split('/'));
  let raw: string;
  try {
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) {
      return { skills: [], warnings: ['The marketplace.json manifest is larger than 512 KiB, so the repository was scanned instead.'] };
    }
    raw = fs.readFileSync(absolute, 'utf8');
  } catch {
    return { skills: [], warnings: ['The marketplace.json manifest could not be read, so the repository was scanned instead.'] };
  }

  let manifest: WireJson;
  try {
    // SAFETY: the manifest is JSON text read from the cloned repository; the parser validates every field it uses.
    manifest = JSON.parse(raw) as WireJson;
  } catch {
    return { skills: [], warnings: ['The marketplace.json manifest is not valid JSON, so the repository was scanned instead.'] };
  }
  if (!isRecord(manifest)) {
    return { skills: [], warnings: ['The marketplace.json manifest is not an object, so the repository was scanned instead.'] };
  }

  const pluginRootValue = isRecord(manifest.metadata) && isString(manifest.metadata.pluginRoot)
    ? manifest.metadata.pluginRoot.trim()
    : '';
  const pluginRoot = pluginRootValue === '' ? input.searchRoot : joinInsideRoot(input.searchRoot, pluginRootValue);
  if (pluginRoot === null) {
    return { skills: [], warnings: ['The marketplace.json pluginRoot points outside the repository, so the repository was scanned instead.'] };
  }

  const plugins = Array.isArray(manifest.plugins) ? manifest.plugins : [];
  if (plugins.length === 0) {
    return { skills: [], warnings: ['The marketplace.json manifest lists no plugins, so the repository was scanned instead.'] };
  }
  if (plugins.length > MAX_MARKETPLACE_PLUGINS) {
    warnings.push(`Only the first ${MAX_MARKETPLACE_PLUGINS} plugins of marketplace.json were read.`);
  }

  const discovered = new Map<string, DiscoveredSkill>();
  for (const entry of plugins.slice(0, MAX_MARKETPLACE_PLUGINS)) {
    if (!isRecord(entry)) continue;
    const pluginName = isString(entry.name) ? entry.name.trim() : '';
    if (pluginName === '') continue;
    const source = entry.source;
    if (!isString(source)) {
      warnings.push(`Skipped the plugin ${pluginName}: only plugins stored in this repository can be imported.`);
      continue;
    }
    const pluginDirectory = joinInsideRoot(pluginRoot, source);
    if (pluginDirectory === null || !isInsideRoot(input.searchRoot, pluginDirectory)) {
      warnings.push(`Skipped the plugin ${pluginName}: its source points outside the repository.`);
      continue;
    }
    for (const declared of declaredSkillRoots(entry.skills)) {
      const root = joinInsideRoot(pluginDirectory, declared);
      if (root === null || !isInsideRoot(input.searchRoot, root)) {
        warnings.push(`Skipped a declared skill path of the plugin ${pluginName}: it points outside the repository.`);
        continue;
      }
      for (const file of skillFilesUnder(input.files, root)) {
        discovered.set(file, { skillPath: file, pluginName });
      }
    }
    for (const file of skillFilesForRoot(input.files, pluginDirectory)) {
      const existing = discovered.get(file);
      if (existing === undefined) discovered.set(file, { skillPath: file, pluginName });
    }
  }

  if (discovered.size === 0) {
    warnings.push('The marketplace.json manifest did not resolve any skill in this repository, so the repository was scanned instead.');
    return { skills: [], warnings };
  }
  return { skills: [...discovered.values()], warnings };
}

function sparsePattern(repoPath: string): string {
  const escaped = repoPath.replace(/[\\*?[\]]/g, (character) => `\\${character}`);
  return `/${escaped}`;
}

async function checkoutPaths(
  policy: GithubTransportPolicy,
  tempDir: string,
  paths: readonly string[],
): Promise<void> {
  if (paths.length === 0) return;
  await runGit(policy, ['sparse-checkout', 'set', '--no-cone', '--', ...paths.map(sparsePattern)], {
    cwd: tempDir,
    timeoutMs: CHECKOUT_TIMEOUT_MS,
  });
  await runGit(policy, ['checkout', '--force', 'HEAD'], { cwd: tempDir, timeoutMs: CHECKOUT_TIMEOUT_MS });
}

function fallbackNameFor(skillPath: string, repository: string): string {
  const directory = path.posix.dirname(skillPath);
  if (directory === '.' || directory === '') return repository.split('/')[1] ?? repository;
  return path.posix.basename(directory);
}

interface SkillMetadata {
  name: string;
  description: string;
}

function readSkillMetadata(input: {
  tempDir: string;
  skillPath: string;
  fallbackName: string;
}): SkillMetadata {
  const absolute = path.join(input.tempDir, ...input.skillPath.split('/'));
  try {
    const stat = fs.statSync(absolute);
    if (!stat.isFile() || stat.size > MAX_SKILL_DOCUMENT_BYTES) {
      return { name: input.fallbackName, description: '' };
    }
  } catch {
    return { name: input.fallbackName, description: '' };
  }
  const loaded = loadSkills({
    cwd: input.tempDir,
    agentDir: input.tempDir,
    skillPaths: [absolute],
    includeDefaults: false,
  }).skills[0];
  const name = loaded?.name.trim() ?? '';
  return {
    name: name === '' ? input.fallbackName : name,
    description: loaded?.description ?? '',
  };
}

function managedRootFor(input: { agentDir: string; directory?: string | undefined }): string {
  if (input.directory === undefined) return path.join(input.agentDir, 'skills');
  let normalized: string;
  try {
    normalized = fs.realpathSync(input.directory);
  } catch {
    normalized = path.resolve(input.directory);
  }
  return path.join(normalized, '.pi', 'skills');
}

export interface GithubScanOptions {
  agentDir: string;
  directory?: string | undefined;
  transport?: GithubTransportPolicy;
}

export async function scanGithubSkillWorkspace(input: {
  source: string;
  options: GithubScanOptions;
}): Promise<GithubSkillWorkspace> {
  const policy = input.options.transport ?? PUBLIC_GITHUB_TRANSPORT;
  const parsed = parsePublicGithubSkillSource(input.source);
  const cloneUrl = policy.cloneUrlFor(parsed.repository);
  const tempDir = createWorkspaceDirectory();
  const warnings: string[] = [];
  try {
    let ref = parsed.ref;
    let subpath = parsed.subpath;
    try {
      await cloneRepository({ policy, cloneUrl, ref, tempDir });
    } catch (error) {
      const clarified = error instanceof GitCommandError && isMissingRef(error) && parsed.treeRefSegments !== null && parsed.treeRefSegments.length > 1
        ? await resolveRefWithSlashes({ policy, cloneUrl, segments: parsed.treeRefSegments })
        : null;
      if (clarified === null) throw error;
      assertRef(clarified.ref);
      removeGithubWorkspace(tempDir);
      fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
      ref = clarified.ref;
      subpath = clarified.subpath;
      await cloneRepository({ policy, cloneUrl, ref, tempDir });
    }

    const commit = (await gitOrFail(policy, ['rev-parse', 'HEAD'], { cwd: tempDir, timeoutMs: LS_TREE_TIMEOUT_MS })).stdout.trim();
    if (commit === '') throw new PiHostError('INTERNAL_ERROR', 'The cloned repository has no commit.');
    let resolvedRef: string;
    if (ref === null) {
      try {
        resolvedRef = (await runGit(policy, ['symbolic-ref', '--short', 'HEAD'], {
          cwd: tempDir,
          timeoutMs: LS_TREE_TIMEOUT_MS,
        })).stdout.trim() || 'HEAD';
      } catch {
        resolvedRef = 'HEAD';
      }
    } else {
      resolvedRef = ref;
    }

    const tree = parseTree((await gitOrFail(policy, ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'], {
      cwd: tempDir,
      timeoutMs: LS_TREE_TIMEOUT_MS,
    })).stdout);
    const files = tree.filter((entry) => isRegularFileMode(entry.mode)).map((entry) => entry.path);
    const fileSet = new Set(files);
    const searchRoot = subpath ?? '';
    const inScope = files.filter((file) => isInsideRoot(searchRoot, file));

    let discoveryMode: GithubSkillDiscoveryMode = 'scan';
    let discovered: DiscoveredSkill[] | null = null;
    const manifestPath = searchRoot === ''
      ? '.claude-plugin/marketplace.json'
      : `${searchRoot}/.claude-plugin/marketplace.json`;
    if (fileSet.has(manifestPath)) {
      const manifestDiscovery = await discoverFromMarketplace({
        policy,
        tempDir,
        searchRoot,
        manifestPath,
        files: fileSet,
      });
      if (manifestDiscovery !== null) {
        warnings.push(...manifestDiscovery.warnings);
        if (manifestDiscovery.skills.length > 0) {
          discoveryMode = 'marketplace';
          discovered = manifestDiscovery.skills;
        }
      }
    }

    if (discovered === null) {
      const scanSet = new Set(inScope.filter((file) => (
        (file === 'SKILL.md' || file.endsWith('/SKILL.md'))
        && !file.split('/').some((segment) => segment === '.git' || segment === 'node_modules')
      )));
      discovered = [...scanSet].map((skillPath) => ({ skillPath }));
    }

    discovered.sort((left, right) => left.skillPath.localeCompare(right.skillPath));
    const totalCount = discovered.length;
    const limited = discovered.slice(0, MAX_GITHUB_SKILL_CANDIDATES);
    const truncated = totalCount > limited.length;
    if (truncated) {
      warnings.push(`Only the first ${MAX_GITHUB_SKILL_CANDIDATES} skills of this repository were read.`);
    }

    await checkoutPaths(policy, tempDir, limited.map((entry) => entry.skillPath));

    const root = managedRootFor(input.options);
    const candidates: GithubScanCandidate[] = [];
    for (const entry of limited) {
      const absolute = path.join(tempDir, ...entry.skillPath.split('/'));
      let size = 0;
      try {
        size = fs.statSync(absolute).size;
      } catch {
        size = 0;
      }
      if (size === 0) {
        warnings.push(`Skipped ${entry.skillPath}: the file could not be read.`);
        continue;
      }
      if (size > MAX_SKILL_DOCUMENT_BYTES) {
        warnings.push(`Skipped ${entry.skillPath}: SKILL.md exceeds 128 KiB.`);
        continue;
      }
      const fallbackName = fallbackNameFor(entry.skillPath, parsed.repository);
      const metadata = readSkillMetadata({ tempDir, skillPath: entry.skillPath, fallbackName });
      const slug = skillImportSlug(metadata.name);
      if (slug === '') {
        warnings.push(`Skipped ${entry.skillPath}: the name cannot be used as a directory name.`);
        continue;
      }
      const repoPath = path.posix.dirname(entry.skillPath);
      const candidate: GithubScanCandidate = {
        repoPath: repoPath === '.' ? '.' : repoPath,
        name: metadata.name,
        description: metadata.description,
        slug,
        alreadyExists: fs.existsSync(path.join(root, slug)),
      };
      if (entry.pluginName !== undefined) candidate.pluginName = entry.pluginName;
      candidates.push(candidate);
    }

    return {
      repository: parsed.repository,
      ref: resolvedRef,
      commit,
      subpath,
      discoveryMode,
      warnings,
      truncated,
      totalCount,
      tempDir,
      candidates,
    };
  } catch (error) {
    removeGithubWorkspace(tempDir);
    if (error instanceof GitCommandError) throw new PiHostError('INVALID_PARAMS', gitFailureMessage(error));
    throw error;
  }
}

export async function checkoutGithubSkillDirectories(input: {
  tempDir: string;
  paths: readonly string[];
  transport?: GithubTransportPolicy;
}): Promise<void> {
  const policy = input.transport ?? PUBLIC_GITHUB_TRANSPORT;
  const paths = [...new Set(input.paths.filter((repoPath) => repoPath !== '.'))];
  if (paths.length === 0) return;
  await checkoutPaths(policy, input.tempDir, paths);
}

export interface FetchedGithubSkillDirectory {
  commit: string;
  tempDir: string;
  directory: string;
}

export async function fetchGithubSkillDirectory(input: {
  repository: string;
  ref: string;
  repoPath: string;
  transport?: GithubTransportPolicy;
}): Promise<FetchedGithubSkillDirectory> {
  const policy = input.transport ?? PUBLIC_GITHUB_TRANSPORT;
  const { repository } = splitRepository(input.repository);
  if (input.ref === '') fail('The tracked branch or tag is missing.');
  assertRef(input.ref);
  const cloneUrl = policy.cloneUrlFor(repository);
  const normalized = input.repoPath === '.' ? '.' : joinInsideRoot('', input.repoPath);
  if (normalized === null || normalized === '' || normalized.split('/').includes('.git')) {
    throw new PiHostError('INVALID_PARAMS', 'The tracked skill path is not valid.');
  }
  const skillFile = normalized === '.' ? 'SKILL.md' : `${normalized}/SKILL.md`;
  const tempDir = createWorkspaceDirectory();
  try {
    await cloneRepository({ policy, cloneUrl, ref: input.ref, tempDir });
    await checkoutPaths(policy, tempDir, [skillFile]);
    const commit = (await gitOrFail(policy, ['rev-parse', 'HEAD'], {
      cwd: tempDir,
      timeoutMs: LS_TREE_TIMEOUT_MS,
    })).stdout.trim();
    const tracked = parseTree((await gitOrFail(
      policy,
      ['ls-tree', '-z', '--full-tree', 'HEAD', '--', skillFile],
      { cwd: tempDir, timeoutMs: LS_TREE_TIMEOUT_MS },
    )).stdout).find((candidate) => candidate.path === skillFile);
    if (tracked === undefined || !isRegularFileMode(tracked.mode)) {
      throw new PiHostError('INVALID_PARAMS', 'The tracked SKILL.md no longer exists in the repository.');
    }
    const directory = normalized === '.' ? tempDir : path.join(tempDir, ...normalized.split('/'));
    const absolute = path.join(directory, 'SKILL.md');
    try {
      const stat = fs.lstatSync(absolute);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SKILL_DOCUMENT_BYTES) {
        throw new PiHostError('INVALID_PARAMS', 'The tracked SKILL.md is missing or exceeds 128 KiB.');
      }
    } catch (error) {
      if (error instanceof PiHostError) throw error;
      throw new PiHostError('INVALID_PARAMS', 'The tracked SKILL.md no longer exists in the repository.');
    }
    return { commit, tempDir, directory };
  } catch (error) {
    removeGithubWorkspace(tempDir);
    if (error instanceof GitCommandError) throw new PiHostError('INVALID_PARAMS', gitFailureMessage(error));
    throw error;
  }
}

export function isPinnedCommit(ref: string): boolean {
  return PINNED_COMMIT_PATTERN.test(ref);
}

export async function listRemoteCommit(input: {
  repository: string;
  ref: string;
  transport?: GithubTransportPolicy;
}): Promise<string | null> {
  const policy = input.transport ?? PUBLIC_GITHUB_TRANSPORT;
  const { repository } = splitRepository(input.repository);
  if (isPinnedCommit(input.ref)) return input.ref;
  if (input.ref !== 'HEAD') assertRef(input.ref);
  const cloneUrl = policy.cloneUrlFor(repository);
  const references = input.ref === 'HEAD' ? ['HEAD'] : [`refs/heads/${input.ref}`, `refs/tags/${input.ref}`];
  const result = await gitOrFail(policy, ['ls-remote', '--', cloneUrl, ...references], {
    timeoutMs: LS_REMOTE_TIMEOUT_MS,
  });
  const resolved = new Map<string, string>();
  for (const line of result.stdout.split('\n')) {
    const [sha, name] = line.split('\t');
    if (sha === undefined || name === undefined) continue;
    resolved.set(name, sha);
  }
  if (input.ref === 'HEAD') return resolved.get('HEAD') ?? null;
  return resolved.get(`refs/heads/${input.ref}`)
    ?? resolved.get(`refs/tags/${input.ref}^{}`)
    ?? resolved.get(`refs/tags/${input.ref}`)
    ?? null;
}
