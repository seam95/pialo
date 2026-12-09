const VERSION_DIRECTORY = /^\d+\.\d+\.\d+$/;
const ASSET_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:js|css)$/;
const REQUEST_PATH = /^\/([^/]+)\/([^/]+)$/;

interface VizAssetRequest {
  version: string;
  asset: string;
}

export const vizAssetRequestOf = (url: string): VizAssetRequest | null => {
  let requestPath = url.split('?', 1)[0] ?? '';
  try {
    requestPath = decodeURI(requestPath);
  } catch {
    return null;
  }
  const match = REQUEST_PATH.exec(requestPath);
  const version = match?.[1];
  const asset = match?.[2];
  if (version === undefined || asset === undefined || !VERSION_DIRECTORY.test(version) || !ASSET_FILE.test(asset)) {
    return null;
  }
  return { version, asset };
};

export const vizAssetContentType = (asset: string): string => (
  asset.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
);
