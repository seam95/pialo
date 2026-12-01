import { getRegisteredRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';

export interface FileDownloadTarget {
  path: string;
}

export const parseFileDownloadLink = (href: string): FileDownloadTarget | null => {
  if (!href.startsWith('/') || href.startsWith('//')) return null;
  let parsed: URL;
  try {
    parsed = new URL(href, 'http://pialo.local');
  } catch {
    return null;
  }
  if (parsed.pathname !== '/api/fs/raw' || parsed.searchParams.get('download') !== 'true') {
    return null;
  }
  const targetPath = parsed.searchParams.get('path')?.trim();
  return targetPath ? { path: targetPath } : null;
};

export const startDesktopFileDownload = (href: string): boolean => {
  const apis = getRegisteredRuntimeAPIs();
  if (!apis?.runtime?.isDesktop) return false;
  const target = parseFileDownloadLink(href);
  if (!target || !apis.files?.downloadFile) return false;
  void apis.files.downloadFile(target.path).catch(() => {});
  return true;
};
