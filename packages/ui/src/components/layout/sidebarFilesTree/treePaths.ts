export const normalizePath = (value: string): string => {
  if (!value) return '';

  const raw = value.replace(/\\/g, '/');
  const hadUncPrefix = raw.startsWith('//');

  let normalized = raw.replace(/\/+/g, '/');
  if (hadUncPrefix && !normalized.startsWith('//')) {
    normalized = `/${normalized}`;
  }

  const isUnixRoot = normalized === '/';
  const isWindowsDriveRoot = /^[A-Za-z]:\/$/.test(normalized);
  if (!isUnixRoot && !isWindowsDriveRoot) {
    normalized = normalized.replace(/\/+$/g, '');
  }

  if (normalized === '') {
    return raw.startsWith('/') ? '/' : '';
  }

  return normalized;
};

export const getRelativePath = (root: string, path: string): string => {
  const normalizedPath = normalizePath(path);
  const normalizedRoot = normalizePath(root).replace(/\/+$/, '');
  if (normalizedPath === normalizedRoot) {
    return '.';
  }
  if (!normalizedRoot) {
    return normalizePath(root) === '/' && normalizedPath.startsWith('/')
      ? normalizedPath.slice(1)
      : normalizedPath;
  }
  if (!normalizedPath.startsWith(`${normalizedRoot}/`)) {
    return normalizedPath;
  }
  return normalizedPath.slice(normalizedRoot.length + 1);
};

export const getDropTargetLabel = (root: string, target: string): string => {
  const relativePath = getRelativePath(root, target);
  if (relativePath !== '.') return relativePath;

  const normalizedRoot = normalizePath(root);
  return normalizedRoot.split('/').filter(Boolean).pop() ?? normalizedRoot;
};

export const isPathUnderRoot = (root: string, path: string): boolean => {
  const normalizedRoot = normalizePath(root);
  const normalizedPath = normalizePath(path);
  if (!normalizedRoot || !normalizedPath || normalizedPath === normalizedRoot) return false;
  const prefix = normalizedRoot.endsWith('/') ? normalizedRoot : `${normalizedRoot}/`;
  return normalizedPath.startsWith(prefix);
};

export const getParentPath = (value: string): string => {
  const normalized = normalizePath(value);
  if (normalized === '/' || /^[A-Za-z]:\/$/.test(normalized)) return normalized;
  const separatorIndex = normalized.lastIndexOf('/');
  if (separatorIndex < 0) return '';
  if (separatorIndex === 0) return '/';
  const parent = normalized.slice(0, separatorIndex);
  if (/^[A-Za-z]:$/.test(parent)) return `${parent}/`;
  return parent;
};

export const isAbsolutePath = (value: string): boolean => {
  return value.startsWith('/') || value.startsWith('//') || /^[A-Za-z]:\//.test(value);
};

const DEFAULT_IGNORED_DIR_NAMES = new Set(['node_modules']);

export const shouldIgnoreEntryName = (name: string): boolean => DEFAULT_IGNORED_DIR_NAMES.has(name);

export const shouldIgnorePath = (path: string): boolean => {
  const normalized = normalizePath(path);
  return normalized === 'node_modules' || normalized.endsWith('/node_modules') || normalized.includes('/node_modules/');
};

interface FileTreeChangePartition {
  toLoad: Set<string>;
  toForget: Set<string>;
}

export const partitionFileTreeChanges = ({
  root,
  expandedPaths,
  loadedDirs,
  directories,
}: {
  root: string;
  expandedPaths: readonly string[];
  loadedDirs: ReadonlySet<string>;
  directories: readonly string[] | null;
}): FileTreeChangePartition => {
  const expanded = new Set(expandedPaths.map((entry) => normalizePath(entry)));
  const rootPrefix = root.endsWith('/') ? root : `${root}/`;
  const isOnScreen = (dir: string): boolean => {
    for (let current = dir; current !== root; current = getParentPath(current)) {
      if (!current.startsWith(rootPrefix) || !expanded.has(current)) return false;
    }
    return true;
  };
  const nearestLoaded = (dir: string): string | null => {
    for (let current = dir; current === root || current.startsWith(rootPrefix); current = getParentPath(current)) {
      if (loadedDirs.has(current)) return current;
      if (current === root) break;
    }
    return null;
  };

  const toLoad = new Set<string>();
  const toForget = new Set<string>();
  for (const changed of directories ?? loadedDirs) {
    const normalized = normalizePath(changed);
    if (isOnScreen(normalized)) {
      const loaded = nearestLoaded(normalized);
      if (loaded) toLoad.add(loaded);
      continue;
    }
    for (let current = normalized; current !== root && current.startsWith(rootPrefix); current = getParentPath(current)) {
      if (loadedDirs.has(current) && !isOnScreen(current)) {
        toForget.add(current);
      }
    }
  }
  return { toLoad, toForget };
};
