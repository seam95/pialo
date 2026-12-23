import { z } from 'zod';

export type ModelDownloadSource = 'huggingface' | 'modelscope';

const DEFAULT_MODELSCOPE_ENDPOINT = 'https://modelscope.cn';
const repoMapSchema = z.record(z.string(), z.string());

const DEFAULT_MODELSCOPE_REPO_MAP = new Map<string, string>([
  ['supertone/supertonic-3', 'supertone/supertonic-3'],
  ['Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice', 'Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice'],
  ['mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit', 'mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-4bit'],
  ['onnx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice', 'onnx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice'],
]);

function trimTrailingSlash(url: string) {
  return url.trim().replace(/\/+$/, '');
}

function readRepoMapOverrides(env: NodeJS.ProcessEnv): Map<string, string> {
  const map = new Map<string, string>(DEFAULT_MODELSCOPE_REPO_MAP);
  const raw = env.PIALO_MODELSCOPE_REPO_MAP?.trim();
  if (!raw) return map;
  try {
    const parsed = repoMapSchema.safeParse(JSON.parse(raw));
    if (parsed.success) {
      for (const [key, value] of Object.entries(parsed.data)) {
        if (value.trim()) {
          map.set(key, value.trim());
        }
      }
    }
  } catch {
    return map;
  }
  return map;
}

export function normalizeModelDownloadSource(
  value: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): ModelDownloadSource {
  const candidate = value?.trim()
    ? value.trim().toLowerCase()
    : (env.PIALO_MODEL_DOWNLOAD_SOURCE ?? '').trim().toLowerCase();
  return candidate === 'modelscope' ? 'modelscope' : 'huggingface';
}

export function resolveAssetDownloadUrl(
  url: string,
  source: ModelDownloadSource = normalizeModelDownloadSource(undefined),
  env: NodeJS.ProcessEnv = process.env,
): string {
  const hfPrefix = /^https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/([^/]+)\/(.+)$/;
  const hfMatch = hfPrefix.exec(url);
  if (hfMatch) {
    const [, repo, rev, filePath] = hfMatch;
    if (!repo || !rev || !filePath) return url;
    if (source === 'modelscope') {
      const base = trimTrailingSlash(env.PIALO_MODELSCOPE_ENDPOINT || DEFAULT_MODELSCOPE_ENDPOINT);
      const repoMap = readRepoMapOverrides(env);
      const mappedRepo = repoMap.get(repo) ?? repo;
      return `${base}/models/${mappedRepo}/resolve/${rev}/${filePath}`;
    }
    const hfMirror = env.PIALO_HF_ENDPOINT?.trim();
    if (hfMirror) {
      return `${trimTrailingSlash(hfMirror)}/${repo}/resolve/${rev}/${filePath}`;
    }
    return url;
  }

  const pypiMirror = env.PIALO_PYPI_MIRROR?.trim();
  if (pypiMirror && url.startsWith('https://files.pythonhosted.org/')) {
    return `${trimTrailingSlash(pypiMirror)}/${url.slice('https://files.pythonhosted.org/'.length)}`;
  }

  const githubMirror = env.PIALO_GITHUB_MIRROR?.trim();
  if (githubMirror && url.startsWith('https://github.com/')) {
    return `${trimTrailingSlash(githubMirror)}/${url.slice('https://github.com/'.length)}`;
  }

  return url;
}
