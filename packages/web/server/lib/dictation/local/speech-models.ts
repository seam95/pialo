import { release } from 'node:os';
import { speechAssets } from './speech-assets.js';
import type { LocalModelCatalog } from './model-catalog.js';

export const SUPERTONIC_LICENSE_ID = 'OpenRAIL-M-2022-08-18';
export const SUPERTONIC_LICENSE_URL =
  'https://huggingface.co/supertone/supertonic-3/blob/3cadd1ee6394adea1bd021217a0e650ede09a323/LICENSE';

export const SUPERTONIC_SPEAKERS = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'];
export const SUPERTONIC_LANGUAGES = [
  'en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu',
  'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi',
];

export const QWEN_SPEAKERS = [
  'Ryan', 'Aiden', 'Vivian', 'Serena', 'Uncle_Fu', 'Dylan', 'Eric', 'Ono_Anna', 'Sohee',
];

export const qwenLanguages = new Map<string, string>(Object.entries({
  en: 'english',
  de: 'german',
  fr: 'french',
  es: 'spanish',
  it: 'italian',
  pt: 'portuguese',
  ru: 'russian',
  ja: 'japanese',
  ko: 'korean',
  zh: 'chinese',
}));

export function detectQwenBackend(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  osRelease: string = release(),
): 'mlx' | 'onnx' {
  if (platform === 'darwin' && arch === 'arm64' && Number.parseInt(osRelease, 10) >= 23) {
    return 'mlx';
  }
  return 'onnx';
}

function filesOf(group: keyof typeof speechAssets) {
  return Object.fromEntries(
    Object.keys(speechAssets[group])
      .filter((name) => !name.endsWith('.whl'))
      .map((name) => [name, name]),
  );
}

export function speechModels(
  backend: 'mlx' | 'onnx',
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): LocalModelCatalog {
  const python = platform === 'win32' ? 'python/python.exe' : 'python/bin/python3.11';
  const qwenBundle = backend === 'mlx' ? 'qwenMlx' : 'qwenOnnx';
  return {
    'supertonic-3': {
      type: 'supertonic',
      bundle: 'supertonic',
      extractedDir: `supertonic-3-${platform}-${arch}`,
      description: 'Supertonic 3 · OpenRAIL-M',
      speakers: SUPERTONIC_SPEAKERS,
      languages: SUPERTONIC_LANGUAGES,
      licenseId: SUPERTONIC_LICENSE_ID,
      licenseUrl: SUPERTONIC_LICENSE_URL,
      files: {
        ...filesOf('supertonic'),
        python,
        model: 'onnx/vector_estimator.onnx',
        runtime: 'runtime/supertonic/core.py',
      },
    },
    'qwen3-tts-0.6b': {
      type: 'qwen',
      bundle: qwenBundle,
      extractedDir: `qwen3-tts-0.6b-${platform}-${arch}-${backend}`,
      description: `Qwen3-TTS 0.6B · ${backend.toUpperCase()} · 4-bit`,
      speakers: QWEN_SPEAKERS,
      languages: [...qwenLanguages.keys()],
      files: {
        ...filesOf(qwenBundle),
        python,
        model: backend === 'mlx' ? 'model.safetensors' : 'cpu_int4/talker_cache.onnx',
        runtime: backend === 'mlx' ? 'runtime/mlx_audio/tts/utils.py' : 'runtime/tokenizers/__init__.py',
      },
    },
  };
}
