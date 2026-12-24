
import { createHash } from 'crypto';
import { createReadStream, createWriteStream } from 'fs';
import { mkdir, rename, rm, stat } from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { execFile, spawn } from 'child_process';
import { promisify } from 'node:util';

import { getLocalSttModelSpec } from './model-catalog.js';
import { normalizeModelDownloadSource, resolveAssetDownloadUrl, type ModelDownloadSource } from './model-download-source.js';
import { speechAssets, type SpeechAssetEntry } from './speech-assets.js';
import { speechRuntimeAssets } from './speech-runtime-assets.js';
import type { NodeFetch } from './node-fetch.js';

declare const fetch: NodeFetch;

const execFileAsync = promisify(execFile);

const INSTALL_RUNTIME_SCRIPT = `
import pathlib, zipfile
for wheel in pathlib.Path.cwd().glob("*.whl"):
    with zipfile.ZipFile(wheel) as archive:
        archive.extractall("runtime")
    wheel.unlink()
`;

export type ModelDownloadProgress = (downloadedBytes: number, totalBytes: number | null) => void;

const DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;

export interface EnsureLocalSttModelOptions {
  modelsDir: string;
  modelId: string;
  downloadSource?: ModelDownloadSource;
  onProgress?: ModelDownloadProgress;
  idleTimeoutMs?: number;
}

export interface SpeechDownloadFile {
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

export function resolveSpeechDownloads(
  spec: ReturnType<typeof getLocalSttModelSpec>,
  source: ModelDownloadSource = normalizeModelDownloadSource(undefined),
  host = `${process.platform}-${process.arch}`,
  env: NodeJS.ProcessEnv = process.env,
): SpeechDownloadFile[] {
  if (!spec.bundle) return [];
  const runtimeAssets: Record<string, Record<string, SpeechAssetEntry>> = speechRuntimeAssets;
  const platform = runtimeAssets[host];
  if (!platform) {
    throw new Error(`Speech runtime unavailable on ${host}`);
  }
  const files: Record<string, SpeechAssetEntry> = {};
  Object.assign(files, speechAssets[spec.bundle], platform);
  const backend = spec.bundle === 'qwenMlx' ? 'mlx' : 'onnx';
  const backendExtras = runtimeAssets[`${host}-${backend}`];
  if (backendExtras) {
    Object.assign(files, backendExtras);
  }
  if (backend === 'onnx' && runtimeAssets.onnxDeps) {
    Object.assign(files, runtimeAssets.onnxDeps);
  }
  if (spec.bundle === 'qwenOnnx') {
    const tokenizer = Object.entries(speechAssets.tokenizer).find(([name]) => name === host)?.[1];
    if (!tokenizer) {
      throw new Error(`Qwen tokenizer unavailable on ${host}`);
    }
    files['tokenizers.whl'] = tokenizer;
  }
  return Object.entries(files).map(([name, [url, bytes, sha256]]) => ({
    name,
    url: resolveAssetDownloadUrl(url, source, env),
    bytes,
    sha256,
  }));
}

export function speechDownloadBytes(id: string): number | undefined {
  const spec = getLocalSttModelSpec(id);
  if (!spec.bundle) return undefined;
  try {
    return resolveSpeechDownloads(spec).reduce((sum, file) => sum + file.bytes, 0);
  } catch {
    return undefined;
  }
}

async function hasRequiredFiles(modelDir: string, requiredFiles: string[]) {
  const results = await Promise.all(
    requiredFiles.map(async (rel) => {
      try {
        const s = await stat(path.join(modelDir, rel));
        if (s.isDirectory()) {
          return true;
        }
        return s.isFile() && s.size > 0;
      } catch {
        return false;
      }
    }),
  );
  return results.every(Boolean);
}

async function downloadToFile(
  url: string,
  outputPath: string,
  onProgress: ModelDownloadProgress | undefined,
  options: { expectedBytes?: number | undefined; idleTimeoutMs?: number | undefined } = {},
) {
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_DOWNLOAD_IDLE_TIMEOUT_MS;
  const controller = new AbortController();
  let idleTimer: NodeJS.Timeout | undefined;
  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      controller.abort(new Error(`Download timed out after ${idleTimeoutMs}ms of inactivity: ${url}`));
    }, idleTimeoutMs);
    idleTimer.unref?.();
  };
  resetIdle();
  let tmpPath = '';
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Failed to download ${url}: ${res.status} ${res.statusText}`);
    }
    if (!res.body) {
      throw new Error(`Failed to download ${url}: missing response body`);
    }

    const totalBytes = Number.parseInt(res.headers.get('content-length') || '', 10) || null;
    if (options.expectedBytes !== undefined && totalBytes !== null && totalBytes > options.expectedBytes) {
      await res.body.cancel().catch(() => undefined);
      throw new Error(`Download size (${totalBytes}) exceeds expected size (${options.expectedBytes}) for ${url}`);
    }
    let downloadedBytes = 0;

    tmpPath = `${outputPath}.tmp-${Date.now()}`;
    await mkdir(path.dirname(outputPath), { recursive: true });

    const nodeStream = Readable.fromWeb(res.body);
    nodeStream.on('data', (chunk: Buffer) => {
      resetIdle();
      downloadedBytes += chunk.length;
      if (options.expectedBytes !== undefined && downloadedBytes > options.expectedBytes) {
        const error = new Error(`Download exceeded expected size (${options.expectedBytes}) for ${url}`);
        controller.abort(error);
        nodeStream.destroy(error);
        return;
      }
      onProgress?.(downloadedBytes, totalBytes);
    });

    await pipeline(nodeStream, createWriteStream(tmpPath), { signal: controller.signal });
    await rename(tmpPath, outputPath);
  } catch (error) {
    if (tmpPath) await rm(tmpPath, { force: true }).catch(() => undefined);
    throw controller.signal.aborted && controller.signal.reason instanceof Error ? controller.signal.reason : error;
  } finally {
    clearTimeout(idleTimer);
  }
}

export function describeTarFailure(code: number | null, stderr: string) {
  const detail = String(stderr || '').trim();
  if (/bzip2/i.test(detail)) {
    return 'Extracting voice models needs the bzip2 program. Install it (for example: apt-get install bzip2) and try again.';
  }
  const lastLine = detail.split(/\r?\n/).filter(Boolean).pop();
  return lastLine ? `tar exited with code ${code}: ${lastLine}` : `tar exited with code ${code}`;
}

async function runArchiveTool(command: string, args: string[], describeFailure: (code: number | null, stderr: string) => string) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4096);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(describeFailure(code, stderr)));
      }
    });
  });
}

async function extractTarArchive(archivePath: string, destDir: string) {
  await mkdir(destDir, { recursive: true });

  let tarPath = archivePath;
  if (process.platform === 'win32' && archivePath.endsWith('.bz2')) {
    const { default: sevenZip } = await import('7zip-bin');
    const decoderPath = sevenZip.path7za.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    await runArchiveTool(decoderPath, ['x', '-tbzip2', '-y', '-bso0', '-bsp0', archivePath, `-o${destDir}`], (code, stderr) => {
      const detail = stderr.trim();
      return detail ? `7-Zip exited with code ${code}: ${detail}` : `7-Zip exited with code ${code}`;
    });
    tarPath = path.join(destDir, path.basename(archivePath, '.bz2'));
  }

  await runArchiveTool('tar', ['xf', tarPath, '-C', destDir], describeTarFailure);
}

async function isNonEmptyFile(filePath: string) {
  try {
    const s = await stat(filePath);
    return s.isFile() && s.size > 0;
  } catch {
    return false;
  }
}

async function sha256Of(filePath: string) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
}

export async function isLocalSttModelCurrent(modelsDir: string, modelId: string) {
  const spec = getLocalSttModelSpec(modelId);
  return hasRequiredFiles(path.join(modelsDir, spec.extractedDir), spec.requiredFiles);
}

export async function installedLocalSttModelDir(modelsDir: string, modelId: string) {
  const spec = getLocalSttModelSpec(modelId);
  for (const dir of [spec.extractedDir, ...(spec.replacesDirs ?? [])]) {
    const modelDir = path.join(modelsDir, dir);
    if (await hasRequiredFiles(modelDir, spec.requiredFiles)) {
      return modelDir;
    }
  }
  return null;
}

export async function isLocalSttModelInstalled(modelsDir: string, modelId: string) {
  return (await installedLocalSttModelDir(modelsDir, modelId)) !== null;
}

export async function removeReplacedLocalSttModelDirs(modelsDir: string, modelId: string) {
  const spec = getLocalSttModelSpec(modelId);
  if (!spec.replacesDirs?.length || !(await isLocalSttModelCurrent(modelsDir, modelId))) {
    return;
  }
  for (const dir of spec.replacesDirs) {
    await rm(path.join(modelsDir, dir), { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function ensureLocalSttModel({ modelsDir, modelId, downloadSource, onProgress, idleTimeoutMs }: EnsureLocalSttModelOptions) {
  const spec = getLocalSttModelSpec(modelId);
  const modelDir = path.join(modelsDir, spec.extractedDir);
  if (await hasRequiredFiles(modelDir, spec.requiredFiles)) {
    return modelDir;
  }

  if (spec.bundle) {
    const resolvedSource = normalizeModelDownloadSource(downloadSource);
    const downloads = resolveSpeechDownloads(spec, resolvedSource);
    const total = downloads.reduce((sum, file) => sum + file.bytes, 0);
    await rm(modelDir, { recursive: true, force: true }).catch(() => undefined);
    const stagingDir = path.join(modelsDir, `.staging-${spec.extractedDir}-${Date.now()}`);
    let completed = 0;
    try {
      for (const file of downloads) {
        const target = path.join(stagingDir, file.name);
        await downloadToFile(file.url, target, (bytes) => onProgress?.(completed + bytes, total), {
          expectedBytes: file.bytes,
          idleTimeoutMs,
        });
        const info = await stat(target);
        if (info.size !== file.bytes || (await sha256Of(target)) !== file.sha256) {
          throw new Error(`${file.name} does not match its checksum. Retry the download.`);
        }
        completed += file.bytes;
      }
      await extractTarArchive(path.join(stagingDir, 'python.tar.gz'), stagingDir);
      await rm(path.join(stagingDir, 'python.tar.gz'));
      const python = spec.files.python;
      if (!python) {
        throw new Error('Missing speech runtime');
      }
      await execFileAsync(path.join(stagingDir, python), ['-I', '-S', '-c', INSTALL_RUNTIME_SCRIPT], {
        cwd: stagingDir,
        windowsHide: true,
        timeout: 120_000,
      });
      if (!(await hasRequiredFiles(stagingDir, spec.requiredFiles))) {
        throw new Error('Incomplete speech model installation');
      }
      await rename(stagingDir, modelDir);
    } finally {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
    return modelDir;
  }

  if (!spec.archiveUrl) {
    throw new Error(`Model ${modelId} has no configured download source on this installation.`);
  }

  await rm(modelDir, { recursive: true, force: true }).catch(() => undefined);

  const downloadsDir = path.join(modelsDir, '.downloads');
  const archiveFilename = path.basename(new URL(spec.archiveUrl).pathname);
  const archivePath = path.join(downloadsDir, archiveFilename);

  if (!(await isNonEmptyFile(archivePath))) {
    const archiveUrl = resolveAssetDownloadUrl(spec.archiveUrl, normalizeModelDownloadSource(downloadSource));
    await downloadToFile(archiveUrl, archivePath, onProgress, { idleTimeoutMs });
  }

  const stagingDir = path.join(modelsDir, `.staging-${spec.extractedDir}-${Date.now()}`);
  try {
    if (spec.archiveSha256) {
      const digest = await sha256Of(archivePath);
      if (digest !== spec.archiveSha256) {
        throw new Error(`Downloaded ${archiveFilename} does not match its checksum. The archive was discarded; retry to re-download.`);
      }
    }
    await extractTarArchive(archivePath, stagingDir);

    const stagedModelDir = path.join(stagingDir, spec.extractedDir);
    if (!(await hasRequiredFiles(stagedModelDir, spec.requiredFiles))) {
      await rm(archivePath, { force: true }).catch(() => undefined);
      throw new Error(
        `Extracted ${archiveFilename}, but required model files are missing or empty. The archive was discarded; retry to re-download.`,
      );
    }

    await rename(stagedModelDir, modelDir);
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    await rm(archivePath, { force: true }).catch(() => undefined);
    throw error;
  }
  await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);

  await rm(archivePath, { force: true }).catch(() => undefined);
  await removeReplacedLocalSttModelDirs(modelsDir, modelId);

  return modelDir;
}
