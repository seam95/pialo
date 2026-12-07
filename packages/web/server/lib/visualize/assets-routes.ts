import { existsSync as defaultExistsSync } from 'node:fs';

import { VIZ_ASSETS_VERSION } from '@pialo/contracts';

import { webPackagePaths } from '../web-package-paths.js';
import type { Application, RequestHandler } from '../shared/http-contracts.js';

export const VIZ_ASSETS_ROUTE = /^\/api\/viz-assets\/([^/]+)\/(.+)$/;
export const VIZ_ASSETS_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
export const VIZ_ASSET_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:js|css)$/;

export interface VizAssetsRouteDependencies {
  fs: Pick<typeof import('node:fs'), 'existsSync' | 'readFileSync'>;
  path: Pick<typeof import('node:path'), 'join' | 'resolve'>;
  env: NodeJS.ProcessEnv;
  distPath?: string | undefined;
}

export interface VizAssetsDirectoryInput {
  env: NodeJS.ProcessEnv;
  path: Pick<typeof import('node:path'), 'join' | 'resolve'>;
  distPath: string;
  exists?: (candidate: string) => boolean;
}

export const resolveVizAssetsDirectory = ({
  env,
  path,
  distPath,
  exists = (candidate) => defaultExistsSync(candidate),
}: VizAssetsDirectoryInput): string => {
  const configured = env.PIALO_DIST_DIR?.trim() ?? '';
  const candidates = [
    ...(configured ? [path.join(path.resolve(configured), 'viz-assets')] : []),
    path.join(distPath, 'viz-assets'),
  ];
  const found = candidates.find((candidate) => exists(path.join(candidate, VIZ_ASSETS_VERSION)));
  return found ?? candidates.at(0) ?? path.join(distPath, 'viz-assets');
};

const isVersionNumber = (value: string | undefined): boolean => (
  value !== undefined && VIZ_ASSETS_VERSION_PATTERN.test(value)
);

const assetNameOf = (value: string | undefined): string | null => (
  value !== undefined && VIZ_ASSET_NAME_PATTERN.test(value) ? value : null
);

const contentTypeOf = (asset: string): string => (
  asset.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
);

export const registerVizAssetsRoutes = (app: Application, dependencies: VizAssetsRouteDependencies): void => {
  const assetsRoot = resolveVizAssetsDirectory({
    env: dependencies.env,
    path: dependencies.path,
    distPath: dependencies.distPath ?? webPackagePaths.dist,
    exists: (candidate) => dependencies.fs.existsSync(candidate),
  });

  const serveAsset: RequestHandler<unknown, { 0: string; 1: string }> = (req, res) => {
    const version = req.params[0];
    const asset = assetNameOf(req.params[1]);
    if (!isVersionNumber(version) || asset === null) {
      return res.status(400).json({ error: 'Invalid viz asset path' });
    }
    const file = version === VIZ_ASSETS_VERSION ? dependencies.path.join(assetsRoot, version, asset) : '';
    if (file === '' || !dependencies.fs.existsSync(file)) {
      return res.status(404).json({ error: 'Visualization asset not found' });
    }
    res.setHeader('Content-Type', contentTypeOf(asset));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Encoding', 'identity');
    return res.status(200).send(dependencies.fs.readFileSync(file, 'utf8'));
  };

  app.get<unknown, { 0: string; 1: string }>(VIZ_ASSETS_ROUTE, serveAsset);
  app.head<unknown, { 0: string; 1: string }>(VIZ_ASSETS_ROUTE, serveAsset);
};
