import nodeFsPromises from 'node:fs/promises';
import nodeOs from 'node:os';
import nodePath from 'node:path';

type PathModule = typeof nodePath;
type HomeRuntime = Pick<typeof nodeOs, 'homedir'>;
type ContainmentFs = Pick<typeof nodeFsPromises, 'realpath'>;

export interface ContainmentOptions {
  path?: PathModule;
  fsPromises?: ContainmentFs;
  os?: HomeRuntime;
}

export type ContainmentResult =
  | { ok: true; resolved: string }
  | { ok: false; reason: 'outside' };

export const isPathWithinRoot = (
  resolvedPath: string,
  rootPath: string | null | undefined,
  path: PathModule = nodePath,
  os: HomeRuntime = nodeOs,
) => {
  const resolvedRoot = path.resolve(rootPath || os.homedir());
  const relative = path.relative(resolvedRoot, resolvedPath);
  if (relative === '') return true;
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return false;
  }
  return true;
};

const hasErrorCode = (error: unknown): error is { code: string } => (
  error !== null && typeof error === 'object'
  && 'code' in error && typeof error.code === 'string'
);

const canonicalizeWithMissingTail = async (
  targetPath: string,
  path: PathModule,
  fsPromises: ContainmentFs,
) => {
  let current = targetPath;
  const missingTail: string[] = [];
  for (;;) {
    try {
      const real = await fsPromises.realpath(current);
      return missingTail.length > 0 ? path.join(real, ...missingTail) : real;
    } catch (error) {
      if (!hasErrorCode(error) || (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')) {
        throw error;
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return targetPath;
      }
      missingTail.unshift(path.basename(current));
      current = parent;
    }
  }
};

export const containedPath = async (
  targetPath: string,
  rootPath: string | null | undefined,
  options: ContainmentOptions = {},
): Promise<ContainmentResult> => {
  const { path = nodePath, fsPromises = nodeFsPromises, os = nodeOs } = options;
  const resolved = path.resolve(targetPath);
  const resolvedRoot = path.resolve(rootPath || os.homedir());
  const canonicalRoot = await canonicalizeWithMissingTail(resolvedRoot, path, fsPromises).catch(() => resolvedRoot);

  if (!isPathWithinRoot(resolved, resolvedRoot, path, os)) {
    return { ok: false, reason: 'outside' };
  }

  const canonicalTarget = await canonicalizeWithMissingTail(resolved, path, fsPromises);
  if (!isPathWithinRoot(canonicalTarget, canonicalRoot, path, os)) {
    return { ok: false, reason: 'outside' };
  }

  return { ok: true, resolved: canonicalTarget };
};

export const containedEntryPath = async (
  targetPath: string,
  rootPath: string | null | undefined,
  options: ContainmentOptions = {},
): Promise<ContainmentResult> => {
  const { path = nodePath, fsPromises = nodeFsPromises, os = nodeOs } = options;
  const resolved = path.resolve(targetPath);
  const resolvedRoot = path.resolve(rootPath || os.homedir());
  if (!isPathWithinRoot(resolved, resolvedRoot, path, os)) {
    return { ok: false, reason: 'outside' };
  }
  const canonicalRoot = await canonicalizeWithMissingTail(resolvedRoot, path, fsPromises).catch(() => resolvedRoot);
  const canonicalParent = await canonicalizeWithMissingTail(path.dirname(resolved), path, fsPromises);
  const entryInCanonicalParent = path.join(canonicalParent, path.basename(resolved));
  if (!isPathWithinRoot(entryInCanonicalParent, canonicalRoot, path, os)) {
    return { ok: false, reason: 'outside' };
  }
  return { ok: true, resolved };
};

export const containedMkdirPath = async (
  targetPath: string,
  rootPath: string | null | undefined,
  options: ContainmentOptions = {},
) => containedPath(targetPath, rootPath, options);

export const containedWritePath = async (
  targetPath: string,
  rootPath: string | null | undefined,
  options: ContainmentOptions = {},
) => containedPath(targetPath, rootPath, options);

export const containedRenamePaths = async (
  sourcePath: string,
  destinationPath: string,
  rootPath: string | null | undefined,
  options: ContainmentOptions = {},
): Promise<
  | { ok: true; source: string; destination: string }
  | { ok: false; reason: 'outside' }
> => {
  const source = await containedEntryPath(sourcePath, rootPath, options);
  if (!source.ok) return { ok: false, reason: 'outside' };
  const destination = await containedEntryPath(destinationPath, rootPath, options);
  if (!destination.ok) return { ok: false, reason: 'outside' };
  return { ok: true, source: source.resolved, destination: destination.resolved };
};
