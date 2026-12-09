import path from 'node:path';

import { vizAssetContentType, vizAssetRequestOf } from './vite-viz-assets-path';

export interface VizAssetResponse {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (body: string | Buffer) => void;
}

export interface VizAssetDependencies {
  outputDirectory: string;
  ensureBuilt: () => Promise<void>;
  read: (file: string) => Buffer;
  logError: (message: string) => void;
}

export const serveVizAsset = async (
  url: string,
  response: VizAssetResponse,
  dependencies: VizAssetDependencies,
): Promise<void> => {
  const request = vizAssetRequestOf(url);
  if (request === null) {
    response.statusCode = 400;
    response.end('Invalid viz asset path');
    return;
  }
  try {
    await dependencies.ensureBuilt();
    const bytes = dependencies.read(path.join(dependencies.outputDirectory, request.version, request.asset));
    response.setHeader('Content-Type', vizAssetContentType(request.asset));
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.end(bytes);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      response.statusCode = 404;
      response.end('Visualization asset not found');
      return;
    }
    dependencies.logError(`viz-assets build failed: ${error instanceof Error ? error.message : String(error)}`);
    response.statusCode = 500;
    response.end('Visualization assets are unavailable');
  }
};
