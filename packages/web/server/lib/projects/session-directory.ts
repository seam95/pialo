import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { createProjectIdFromPath } from './project-id.js';
import type { Application } from '../shared/http-contracts.js';
import type { SessionProject, SessionProjectDependencies } from './contracts.js';

const requestSchema = z.object({ sessionId: z.string().trim().min(1), directory: z.string().trim().min(1) });
const contains = (root: string, directory: string) => {
  const relative = path.relative(root, directory);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};

const readText = (target: string) => fs.promises.readFile(target, 'utf8').catch(() => null);

const primaryWorktreeRootOf = (worktreeRoot: string, gitEntry: string) => {
  return readText(gitEntry).then((content) => {
    const match = content?.match(/^gitdir:\s*(.+)$/m);
    if (!match?.[1]) return null;
    const adminDirectory = path.resolve(worktreeRoot, match[1].trim());
    return readText(path.join(adminDirectory, 'commondir')).then((common) => {
      if (common !== null) return path.dirname(path.resolve(adminDirectory, common.trim()));
      const marker = `${path.sep}worktrees${path.sep}`;
      const index = adminDirectory.lastIndexOf(marker);
      return index < 0 ? null : path.dirname(adminDirectory.slice(0, index));
    });
  });
};

const findLinkedWorktreeRoot = async (directory: string) => {
  for (let current = directory; ; current = path.dirname(current)) {
    const gitEntry = path.join(current, '.git');
    const info = await fs.promises.lstat(gitEntry).catch(() => null);
    if (info) return info.isFile() ? primaryWorktreeRootOf(current, gitEntry) : null;
    if (path.dirname(current) === current) return null;
  }
};

export const registerSessionProjectRoutes = (app: Application, {
  validateDirectoryPath, registerSessionProject, resolveSessionDirectory, emitWorktreeChanged,
  linkedWorktreeRoot = findLinkedWorktreeRoot,
}: SessionProjectDependencies) => {
  app.post('/api/projects/session-directory', async (req, res) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'A host session directory is required' });
    }
    try {
      const validated = await validateDirectoryPath(parsed.data.directory);
      if (!validated.ok) return res.status(400).json({ error: validated.error });
      const directory = validated.directory;
      const recorded = await resolveSessionDirectory(parsed.data.sessionId, directory);
      if (!recorded) {
        return res.status(404).json({ error: 'Session not found' });
      }
      if ((await validateDirectoryPath(recorded)).directory !== directory) {
        return res.status(409).json({ error: 'The session directory changed' });
      }
      const project = await registerSessionProject(async (projects) => {
        const existing = projects.filter((entry) => contains(entry.path, directory))
          .sort((left, right) => right.path.length - left.path.length)[0];
        if (existing) return existing;
        const worktreeRoot = await linkedWorktreeRoot(directory);
        if (worktreeRoot) {
          for (const entry of projects) {
            if (entry.path === worktreeRoot || contains(worktreeRoot, entry.path)) return entry;
          }
        }
        return { id: createProjectIdFromPath(directory), path: directory, label: path.basename(directory) || directory, addedAt: Date.now(), lastOpenedAt: Date.now() };
      });
      if (worktreeRootProject(project, directory)) {
        emitWorktreeChanged?.({ directories: [project.path, directory], at: Date.now() });
      }
      return res.json({ project, directory });
    } catch {
      return res.status(503).json({ error: 'Session project could not be registered' });
    }
  });
};

const worktreeRootProject = (project: SessionProject, directory: string) => (
  path.resolve(project.path) !== path.resolve(directory)
);
