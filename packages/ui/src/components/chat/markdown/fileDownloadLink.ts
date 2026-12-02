import { toast } from '@/components/ui';
import { getRegisteredRuntimeAPIs } from '@/contexts/runtimeAPIRegistry';
import type { FilesAPI } from '@/lib/api/types';

type FileDownloadOptions = NonNullable<Parameters<NonNullable<FilesAPI['downloadFile']>>[1]>;

export interface FileDownloadTarget {
  path: string;
  options?: FileDownloadOptions;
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
  if (!targetPath) return null;

  const allowOutsideWorkspace = parsed.searchParams.get('allowOutsideWorkspace') === 'true';
  const outsideFileGrant = parsed.searchParams.get('outsideFileGrant')?.trim() || undefined;
  const directory = parsed.searchParams.get('directory')?.trim() || undefined;
  const options: FileDownloadOptions = {};
  if (allowOutsideWorkspace) options.allowOutsideWorkspace = true;
  if (outsideFileGrant) options.outsideFileGrant = outsideFileGrant;
  if (directory) options.directory = directory;
  return Object.keys(options).length > 0 ? { path: targetPath, options } : { path: targetPath };
};

export const startDesktopFileDownload = (href: string): boolean => {
  const apis = getRegisteredRuntimeAPIs();
  if (!apis?.runtime?.isDesktop) return false;
  const target = parseFileDownloadLink(href);
  if (!target || !apis.files?.downloadFile) return false;
  void (target.options
    ? apis.files.downloadFile(target.path, target.options)
    : apis.files.downloadFile(target.path)
  ).catch((error) => {
    const message = error instanceof Error && error.message.trim() ? error.message : 'Download failed';
    toast.error(message);
  });
  return true;
};
