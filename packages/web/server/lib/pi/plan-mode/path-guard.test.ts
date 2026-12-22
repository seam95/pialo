import { existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  checkPlanWritePath,
  ensureVerifiedPlanParentDir,
  extractWriteEditTargetPath,
  isPlanMarkdownRelativePath,
} from './path-guard.js';

const tempDirs: string[] = [];

const makeTempDir = (): string => {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'pialo-plan-guard-')));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('extractWriteEditTargetPath', () => {
  it('accepts a single valid path string', () => {
    expect(extractWriteEditTargetPath({ path: 'docs/plans/a.md', content: 'hi' }))
      .toEqual({ ok: true, rawPath: 'docs/plans/a.md' });
  });

  it('rejects conflicting path aliases and non-path-only aliases', () => {
    expect(extractWriteEditTargetPath({ path: 'docs/plans/a.md', file_path: 'src/evil.ts' }).ok).toBe(false);
    expect(extractWriteEditTargetPath({ file_path: 'docs/plans/a.md' }).ok).toBe(false);
    expect(extractWriteEditTargetPath({ path: 'docs/plans/\u0000a.md' }).ok).toBe(false);
    expect(extractWriteEditTargetPath({ path: '   ' }).ok).toBe(false);
  });
});

describe('checkPlanWritePath', () => {
  it('allows creating Markdown files under missing default and custom plan dirs', () => {
    const root = makeTempDir();
    const first = checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans/2026-12-22-demo.md',
    });
    expect(first.allowed).toBe(true);
    if (first.allowed) expect(first.normalizedRelativePath).toBe('docs/plans/2026-12-22-demo.md');

    const nested = checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans/nested/spec.markdown',
    });
    expect(nested.allowed).toBe(true);

    const custom = checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: '.pialo/plans',
      planPath: null,
      rawTargetPath: '.pialo/plans/a.md',
    });
    expect(custom.allowed).toBe(true);
    expect(isPlanMarkdownRelativePath('docs/plans/a.ts')).toBe(false);
    expect(isPlanMarkdownRelativePath('docs/plans/a.markdown')).toBe(true);
  });

  it('restricts writes to the bound plan file and rejects non-markdown files', () => {
    const root = makeTempDir();
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: 'docs/plans/bound.md',
      rawTargetPath: 'docs/plans/bound.md',
    }).allowed).toBe(true);
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: 'docs/plans/bound.md',
      rawTargetPath: 'docs/plans/other.md',
    }).allowed).toBe(false);
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans/script.sh',
    }).allowed).toBe(false);
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans',
    }).allowed).toBe(false);
  });

  it('rejects source files, traversal, @-prefixed paths, file:// escapes, and leaves no dirs', () => {
    const root = makeTempDir();
    const cases = [
      'src/index.ts',
      'docs/plans/../secret.ts',
      '@docs/plans/a.md',
      '@~/evil.md',
      'file:///etc/passwd',
      'file://not valid url',
      'docs/plans/\u0000evil.md',
    ];
    for (const target of cases) {
      expect(checkPlanWritePath({
        sessionDirectory: root,
        planDirectory: 'docs/plans',
        planPath: null,
        rawTargetPath: target,
      }).allowed).toBe(false);
    }
    expect(existsSync(path.join(root, 'docs'))).toBe(false);
  });

  it('rejects symlinked plan directory, nested symlink directory, symlink target, and hard links', () => {
    const root = makeTempDir();
    const outside = makeTempDir();
    writeFileSync(path.join(outside, 'secret.md'), '# secret');

    mkdirSync(path.join(root, 'docs'), { recursive: true });
    symlinkSync(outside, path.join(root, 'docs', 'plans'));
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans/secret.md',
    }).allowed).toBe(false);

    rmSync(path.join(root, 'docs', 'plans'));
    mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    symlinkSync(outside, path.join(root, 'docs', 'plans', 'link-dir'));
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans/link-dir/nested/a.md',
    }).allowed).toBe(false);

    symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'docs', 'plans', 'linked.md'));
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans/linked.md',
    }).allowed).toBe(false);

    linkSync(path.join(outside, 'secret.md'), path.join(root, 'docs', 'plans', 'hardlink.md'));
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans/hardlink.md',
    }).allowed).toBe(false);
  });

  it('rejects ambiguous edit candidates that match multiple existing files', () => {
    const root = makeTempDir();
    mkdirSync(path.join(root, 'docs', 'plans'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'plans', 'a 1.md'), 'plain');
    writeFileSync(path.join(root, 'docs', 'plans', 'a\u00A01.md'), 'nbsp');
    expect(checkPlanWritePath({
      sessionDirectory: root,
      planDirectory: 'docs/plans',
      planPath: null,
      rawTargetPath: 'docs/plans/a\u00A01.md',
      toolName: 'edit',
    }).allowed).toBe(false);
  });

  it('creates missing parent dirs safely and re-verifies boundaries', () => {
    const root = makeTempDir();
    const created = ensureVerifiedPlanParentDir(root, 'docs/plans', 'docs/plans/sub/plan.md');
    expect(created.ok).toBe(true);
    expect(existsSync(path.join(root, 'docs', 'plans', 'sub'))).toBe(true);
  });
});
