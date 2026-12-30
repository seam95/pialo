import type { Application, Request, Response } from '../shared/http-contracts.js';
import type { JsonValue } from '../shared/json-values.js';
import { isString } from '../shared/object-guards.js';
import type { ProjectDirectoryRequest, ProjectDirectoryResolution } from '../projects/project-directory-runtime.js';

export interface PwaSettings {
  pwaAppName?: JsonValue;
  pwaOrientation?: JsonValue;
}

export interface RecentPwaSession {
  sessionId: string;
  directory: string;
  title: string;
  updatedAt: number;
}

export interface PwaManifestDependencies {
  resolveProjectDirectory: (request: ProjectDirectoryRequest) => Promise<ProjectDirectoryResolution>;
  listRecentSessions: () => Promise<RecentPwaSession[]>;
  readSettingsFromDiskMigrated: () => Promise<PwaSettings>;
  normalizePwaAppName: (value: JsonValue | undefined, fallback: string) => string;
  normalizePwaOrientation: (value: JsonValue | undefined, fallback: string) => string;
  isRequestAuthorized: (req: Request, res: Response) => Promise<boolean>;
}

interface PwaShortcut {
  name: string;
  short_name: string;
  description: string;
  url: string;
  icons: { src: string; sizes: string; type: string }[];
}

const DEFAULT_PWA_APP_NAME = 'Pialo';
const mapPwaOrientationToManifest = (value: string) => {
  if (value === 'portrait') {
    return 'portrait-primary';
  }
  if (value === 'landscape') {
    return 'landscape-primary';
  }
  return undefined;
};

export const registerPwaManifestRoute = (app: Application, dependencies: PwaManifestDependencies) => {
  const {
    resolveProjectDirectory,
    listRecentSessions,
    readSettingsFromDiskMigrated,
    normalizePwaAppName,
    normalizePwaOrientation,
    isRequestAuthorized,
  } = dependencies;

  const recentPwaSessionsCache = new Map<string, { at: number; data: PwaShortcut[] }>();

  const getRecentPwaSessionShortcuts = async () => {
    const now = Date.now();

    const resolvedDirectoryResult = await resolveProjectDirectory({}).catch(() => ({ directory: null }));
    const preferredDirectory = resolvedDirectoryResult?.directory ?? null;

    const cacheKey = preferredDirectory ? `dir:${preferredDirectory}` : 'global';
    const cached = recentPwaSessionsCache.get(cacheKey);
    if (cached && now - cached.at < 5000) {
      return cached.data;
    }

    const normalizeShortcutTitle = (value: string, fallback: string) => {
      const normalized = normalizePwaAppName(value, fallback);
      return normalized.length > 48 ? normalized.slice(0, 48) : normalized;
    };

    const normalizeDirectory = (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) return '';
      const normalized = trimmed.replace(/\\/g, '/');
      return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
    };

    const matchesPreferredDirectory = (directory: string) => {
      const normalizedDirectory = normalizeDirectory(preferredDirectory ?? '');
      if (!normalizedDirectory) return true;
      const candidate = normalizeDirectory(directory);
      if (!candidate) return false;
      const prefix = normalizedDirectory === '/' ? '/' : `${normalizedDirectory}/`;
      return candidate === normalizedDirectory || candidate.startsWith(prefix);
    };

    try {
      const sessions = await listRecentSessions();
      const seen = new Set<string>();
      const rows: { id: string; title: string; updatedAt: number }[] = [];
      for (const session of sessions) {
        const id = session.sessionId.trim().slice(0, 160);
        if (!id || seen.has(id) || !matchesPreferredDirectory(session.directory)) continue;
        seen.add(id);
        rows.push({
          id,
          title: normalizeShortcutTitle(session.title, `Session ${rows.length + 1}`),
          updatedAt: Number.isFinite(session.updatedAt) ? session.updatedAt : 0,
        });
      }
      rows.sort((a, b) => b.updatedAt - a.updatedAt);
      const shortcuts = rows.slice(0, 3).map((session) => ({
        name: session.title,
        short_name: session.title.length > 32 ? session.title.slice(0, 32) : session.title,
        description: 'Open recent session',
        url: `/?session=${encodeURIComponent(session.id)}`,
        icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }],
      }));
      recentPwaSessionsCache.set(cacheKey, { at: now, data: shortcuts });
      return shortcuts;
    } catch {
      recentPwaSessionsCache.set(cacheKey, { at: now, data: [] });
      return [];
    }
  };

  app.get('/manifest.webmanifest', async (req, res) => {
    const hasQueryOverride =
      isString(req.query?.pwa_name)
      || isString(req.query?.app_name)
      || isString(req.query?.appName);

    let queryValueRaw = '';
    if (isString(req.query?.pwa_name)) {
      queryValueRaw = req.query.pwa_name;
    } else if (isString(req.query?.app_name)) {
      queryValueRaw = req.query.app_name;
    } else if (isString(req.query?.appName)) {
      queryValueRaw = req.query.appName;
    }

    const queryOverrideName = normalizePwaAppName(queryValueRaw, '');
    const hasOrientationOverride = isString(req.query?.orientation);
    const queryOverrideOrientation = normalizePwaOrientation(req.query?.orientation, 'system');

    let storedName = '';
    let storedOrientation = 'system';
    try {
      const settings = await readSettingsFromDiskMigrated();
      storedName = normalizePwaAppName(settings?.pwaAppName, '');
      storedOrientation = normalizePwaOrientation(settings?.pwaOrientation, 'system');
    } catch {
      storedName = '';
      storedOrientation = 'system';
    }

    const appName = hasQueryOverride
      ? (queryOverrideName || DEFAULT_PWA_APP_NAME)
      : (storedName || DEFAULT_PWA_APP_NAME);
    const manifestOrientation = mapPwaOrientationToManifest(
      hasOrientationOverride ? queryOverrideOrientation : storedOrientation
    );

    const shortName = appName.length > 30 ? appName.slice(0, 30) : appName;
    const recentSessionShortcuts = await isRequestAuthorized(req, res).catch(() => false)
      ? await getRecentPwaSessionShortcuts()
      : [];

    const manifest = {
      name: appName,
      short_name: shortName,
      description: 'Web and desktop companion for the Pialo Pi agent',
      id: '/',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      display_override: ['window-controls-overlay'],
      background_color: '#000000',
      theme_color: '#4a6a9e',
      ...(manifestOrientation && { orientation: manifestOrientation }),
      icons: [
        { src: '/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/pwa-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
        { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        { src: '/apple-touch-icon-180x180.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
        { src: '/apple-touch-icon-152x152.png', sizes: '152x152', type: 'image/png', purpose: 'any' },
        { src: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
        { src: '/favicon-16.png', sizes: '16x16', type: 'image/png' },
      ],
      shortcuts: [
        {
          name: 'Appearance Settings',
          short_name: 'Settings',
          description: 'Open appearance settings',
          url: '/?settings=appearance',
          icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }],
        },
        ...recentSessionShortcuts,
      ],
      categories: ['developer', 'tools', 'productivity'],
      lang: 'en',
    };

    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    res.type('application/manifest+json');
    res.send(JSON.stringify(manifest));
  });
};
