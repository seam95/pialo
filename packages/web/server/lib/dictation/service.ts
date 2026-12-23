import { z } from 'zod';
import { readVoiceKey } from '../tts/voice-keys.js';
import { detectTextLanguage } from '../tts/language-detect.js';
import { isString } from '../shared/object-guards.js';

import { readFile, rm, writeFile } from 'fs/promises';
import path from 'path';

import { createSpeechEngine } from './local/speech-engine.js';
import { qwenLanguages, SUPERTONIC_LICENSE_ID } from './local/speech-models.js';
import { normalizeModelDownloadSource, type ModelDownloadSource } from './local/model-download-source.js';
import { DictationWorkerClient, WorkerBackedTranscriptionSession } from './local/worker-client.js';
import { OpenAICompatibleTranscriptionSession } from './openai-compatible-session.js';
import { PendingTranscriptionSession } from './pending-session.js';
import {
  DEFAULT_LOCAL_STT_MODEL,
  DEFAULT_LOCAL_TTS_MODEL,
  PREVIOUS_DEFAULT_LOCAL_STT_MODEL,
  REPLACED_DEFAULT_LOCAL_STT_MODEL,
  getLocalTtsDefaultSpeaker,
  listLocalTtsModelsForLanguage,
  resolveLocalTtsModelForLanguage,
  LOCAL_STT_MODEL_CATALOG,
  LOCAL_STT_MODEL_IDS,
  LOCAL_TTS_MODEL_CATALOG,
  LOCAL_TTS_MODEL_IDS,
  RETIRED_LOCAL_MODEL_DIRS,
  getLocalSttModelSpec,
  isLocalModelId,
  isLocalSttModelId,
  isLocalTtsModelId,
} from './local/model-catalog.js';
import {
  ensureLocalSttModel,
  installedLocalSttModelDir,
  isLocalSttModelCurrent,
  isLocalSttModelInstalled,
  removeReplacedLocalSttModelDirs,
  speechDownloadBytes,
} from './local/model-downloader.js';
import type { LocalModelCatalog } from './local/model-catalog.js';
import type { DictationSessionResult, DictationStartOptions } from './stream-manager.js';

export interface DictationStatusOptions {
  provider?: string | undefined;
  localModel?: string | undefined;
}

export const languageVoicesSchema = z.array(z.object({
  language: z.string().regex(/^[a-z]{2,3}$/),
  model: z.string().max(100),
  speakerId: z.number().int().nonnegative(),
})).max(100);

export function preferredSpeaker(input: z.infer<typeof languageVoicesSchema>, language: string) {
  const choice = input.find((entry) => entry.language === language);
  if (!choice || !isLocalTtsModelId(choice.model)) return undefined;
  const { model, speakerId } = choice;
  const spec = LOCAL_TTS_MODEL_CATALOG[model];
  if (!spec?.languages?.includes(language)) return undefined;
  if (model === 'kokoro-multi-lang-v1_1' && (speakerId < 3 ? 'en' : 'zh') !== language) return undefined;
  const count = spec.speakers?.length ?? (model === 'kokoro-multi-lang-v1_1' ? 103 : model === DEFAULT_LOCAL_TTS_MODEL ? 11 : 1);
  return speakerId < count ? choice : undefined;
}

export interface SynthesizeSpeechOptions {
  text: string;
  model?: string | undefined;
  speakerId?: number | undefined;
  speed?: number | undefined;
  pitch?: number | undefined;
  language?: string | undefined;
  languageSample?: string | undefined;
  languageVoices?: z.infer<typeof languageVoicesSchema> | undefined;
}

export interface ModelDownloadRequestOptions {
  acceptedLicense?: string | undefined;
  downloadSource?: ModelDownloadSource | undefined;
}

const LICENSE_ACCEPTANCES_FILE = '.license-acceptances.json';
const licenseAcceptancesSchema = z.record(z.string(), z.object({
  license: z.string(),
  acceptedAt: z.string().catch(''),
})).catch({});

async function readLicenseAcceptances(modelsDir: string): Promise<Record<string, { license: string; acceptedAt: string }>> {
  try {
    const raw = await readFile(path.join(modelsDir, LICENSE_ACCEPTANCES_FILE), 'utf8');
    return licenseAcceptancesSchema.parse(JSON.parse(raw));
  } catch {
    return {};
  }
}

async function saveLicenseAcceptance(modelsDir: string, modelId: string, license: string): Promise<void> {
  const { mkdir } = await import('fs/promises');
  await mkdir(modelsDir, { recursive: true });
  const existing = await readLicenseAcceptances(modelsDir);
  existing[modelId] = { license, acceptedAt: new Date().toISOString() };
  await writeFile(path.join(modelsDir, LICENSE_ACCEPTANCES_FILE), JSON.stringify(existing, null, 2), 'utf8');
}

interface OpenAICompatibleWireConfig {
  baseUrl?: unknown;
  model?: unknown;
  apiKey?: unknown;
  endpointPath?: unknown;
}

function hasConfigFields(value: unknown): value is OpenAICompatibleWireConfig {
  return Boolean(value);
}

function hasMessage(value: unknown): value is { message?: unknown } {
  return value !== null && value !== undefined;
}

export function createDictationService({ modelsDir }: { modelsDir: string }) {
  for (const dir of RETIRED_LOCAL_MODEL_DIRS) {
    void rm(path.join(modelsDir, dir), { recursive: true, force: true }).catch(() => undefined);
  }
  for (const modelId of LOCAL_STT_MODEL_IDS) {
    void removeReplacedLocalSttModelDirs(modelsDir, modelId);
  }
  const workerClient = new DictationWorkerClient();
  const engines = new Map<string, ReturnType<typeof createSpeechEngine>>();
  const downloadStates = new Map<string, 'downloading' | 'error'>();
  const downloadErrors = new Map<string, unknown>();
  const downloadPromises = new Map<string, Promise<void>>();
  const downloadProgress = new Map<string, number | null>();

  const startModelDownload = (modelId: string, downloadSource?: ModelDownloadSource) => {
    const existing = downloadPromises.get(modelId);
    if (existing) {
      return existing;
    }
    downloadStates.set(modelId, 'downloading');
    downloadErrors.delete(modelId);
    downloadProgress.set(modelId, 0);
    const promise = ensureLocalSttModel({
      modelsDir,
      modelId,
      downloadSource: normalizeModelDownloadSource(downloadSource),
      onProgress: (downloadedBytes, totalBytes) => {
        downloadProgress.set(
          modelId,
          totalBytes ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : null,
        );
      },
    })
      .then(() => {
        downloadStates.delete(modelId);
        downloadPromises.delete(modelId);
        downloadProgress.delete(modelId);
      })
      .catch((cause: unknown) => {
        downloadStates.set(modelId, 'error');
        downloadErrors.set(modelId, (hasMessage(cause) && cause.message) || String(cause));
        downloadPromises.delete(modelId);
        downloadProgress.delete(modelId);
      });
    downloadPromises.set(modelId, promise);
    return promise;
  };

  const resolveLocalModelId = async (requested: DictationStartOptions['localModel']) => {
    if (isLocalSttModelId(requested)) {
      return requested;
    }
    if (await isLocalSttModelInstalled(modelsDir, PREVIOUS_DEFAULT_LOCAL_STT_MODEL)) {
      return PREVIOUS_DEFAULT_LOCAL_STT_MODEL;
    }
    if (
      !(await isLocalSttModelInstalled(modelsDir, DEFAULT_LOCAL_STT_MODEL))
      && (await isLocalSttModelInstalled(modelsDir, REPLACED_DEFAULT_LOCAL_STT_MODEL))
    ) {
      return REPLACED_DEFAULT_LOCAL_STT_MODEL;
    }
    return DEFAULT_LOCAL_STT_MODEL;
  };

  const createSttSession = async (options: DictationStartOptions = {}): Promise<DictationSessionResult> => {
    const provider = options.provider === 'openai-compatible' ? 'openai-compatible' : 'local';

    if (provider === 'openai-compatible') {
      const wireConfig = options.openaiCompatible;
      const config = hasConfigFields(wireConfig) ? wireConfig : {};
      const session = new OpenAICompatibleTranscriptionSession({
        baseURL: config.baseUrl,
        model: config.model,
        apiKey: config.apiKey || readVoiceKey('stt', isString(config.baseUrl) ? config.baseUrl : undefined),
        language: options.language || undefined,
        endpointPath: config.endpointPath,
      });
      try {
        await session.connect();
      } catch (error) {
        return {
          error: (hasMessage(error) && error.message) || String(error),
          retryable: false,
          reasonCode: 'stt_not_configured',
        };
      }
      return { session };
    }

    const modelId = await resolveLocalModelId(options.localModel);
    if (modelId === REPLACED_DEFAULT_LOCAL_STT_MODEL && !isLocalSttModelId(options.localModel)
      && Boolean(getLocalSttModelSpec(DEFAULT_LOCAL_STT_MODEL).archiveUrl)
      && downloadStates.get(DEFAULT_LOCAL_STT_MODEL) !== 'error') {
      void startModelDownload(DEFAULT_LOCAL_STT_MODEL);
    }
    const modelDir = await installedLocalSttModelDir(modelsDir, modelId);
    if (!modelDir) {
      const state = downloadStates.get(modelId);
      if (state === 'error') {
        const message = downloadErrors.get(modelId) || 'Model download failed';
        downloadStates.delete(modelId);
        return {
          error: `Failed to download dictation model: ${message}`,
          retryable: true,
          reasonCode: 'model_download_failed',
        };
      }
      void startModelDownload(modelId);
      return {
        error: 'Dictation model is downloading',
        retryable: true,
        reasonCode: 'model_download_in_progress',
      };
    }

    if (Boolean(getLocalSttModelSpec(modelId).archiveUrl)
      && !(await isLocalSttModelCurrent(modelsDir, modelId))
      && downloadStates.get(modelId) !== 'error') {
      void startModelDownload(modelId);
    }

    const connect = async (dir: string): Promise<DictationSessionResult> => {
      const session = new WorkerBackedTranscriptionSession(workerClient, { modelDir: dir, modelId, language: options.language });
      try {
        await session.connect();
        return { session };
      } catch (error) {
        const message = (hasMessage(error) && error.message) || String(error);
        if (/Load model|Protobuf parsing failed/i.test(`${message}`)) {
          await rm(dir, { recursive: true, force: true })
            .catch(() => undefined);
          return {
            error: 'Dictation model files were corrupt and have been removed; retry to re-download',
            retryable: true,
            reasonCode: 'model_corrupt',
          };
        }
        return {
          error: message,
          retryable: true,
          reasonCode: 'stt_unavailable',
        };
      }
    };
    return {
      session: new PendingTranscriptionSession({
        connect: async () => {
          const result = await connect(modelDir);
          const currentDir = result.session ? null : await installedLocalSttModelDir(modelsDir, modelId);
          return currentDir && currentDir !== modelDir ? connect(currentDir) : result;
        },
      }),
    };
  };

  const getStatus = async (options: DictationStatusOptions = {}) => {
    const provider = options.provider === 'openai-compatible' ? 'openai-compatible' : 'local';
    const modelId = await resolveLocalModelId(options.localModel);

    const licenses = await readLicenseAcceptances(modelsDir);
    const describeModel = async (id: string, catalog: LocalModelCatalog) => {
      const model = catalog[id];
      if (model === undefined) throw new TypeError("Cannot read properties of undefined (reading 'description')");
      return {
        id,
        description: model.description,
        downloadBytes: speechDownloadBytes(id),
        speakers: model.speakers,
        languages: model.languages,
        licenseId: model.licenseId,
        licenseUrl: model.licenseUrl,
        licenseAccepted: model.licenseId ? licenses[id]?.license === model.licenseId : undefined,
        installed: await isLocalSttModelInstalled(modelsDir, id),
        downloading: downloadStates.get(id) === 'downloading',
        downloadProgress: downloadProgress.get(id) ?? null,
        downloadError: downloadErrors.get(id) || null,
      };
    };

    const models = await Promise.all(
      LOCAL_STT_MODEL_IDS.map((id) => describeModel(id, LOCAL_STT_MODEL_CATALOG)),
    );
    const ttsModels = await Promise.all(
      LOCAL_TTS_MODEL_IDS.map((id) => describeModel(id, LOCAL_TTS_MODEL_CATALOG)),
    );
    const defaultDownloadSource = normalizeModelDownloadSource(undefined);

    if (provider === 'openai-compatible') {
      return { provider, available: true, defaultDownloadSource, models, ttsModels };
    }

    const model = models.find((entry) => entry.id === modelId) || null;
    if (model?.installed) {
      return { provider, available: true, activeModel: modelId, defaultDownloadSource, models, ttsModels };
    }
    if (model?.downloading) {
      return {
        provider,
        available: false,
        reasonCode: 'model_download_in_progress',
        activeModel: modelId,
        defaultDownloadSource,
        models,
        ttsModels,
      };
    }
    if (model?.downloadError) {
      return {
        provider,
        available: false,
        reasonCode: 'model_download_failed',
        error: model.downloadError,
        activeModel: modelId,
        defaultDownloadSource,
        models,
        ttsModels,
      };
    }
    return {
      provider,
      available: false,
      reasonCode: 'models_missing',
      activeModel: modelId,
      defaultDownloadSource,
      models,
      ttsModels,
    };
  };

  const synthesizeSpeech = async ({ text, model, speakerId, speed, pitch, language, languageSample, languageVoices }: SynthesizeSpeechOptions) => {
    const requestedModelId = isLocalTtsModelId(model) ? model : DEFAULT_LOCAL_TTS_MODEL;
    let modelId = requestedModelId;
    let resolvedLanguage = null;
    if (language === 'auto') {
      resolvedLanguage = detectTextLanguage(languageSample || text).language;
      const candidates = listLocalTtsModelsForLanguage(resolvedLanguage);
      let forLanguage: string | null = candidates.includes(requestedModelId) ? requestedModelId : null;
      if (!forLanguage) {
        for (const candidate of candidates) {
          if (await isLocalSttModelInstalled(modelsDir, candidate)) {
            forLanguage = candidate;
            break;
          }
        }
      }
      forLanguage ??= resolveLocalTtsModelForLanguage(resolvedLanguage, requestedModelId);
      const switchKokoro = forLanguage === 'kokoro-multi-lang-v1_1'
        && ((speakerId ?? 0) < 3 ? 'en' : 'zh') !== resolvedLanguage;
      const choice = languageVoices ? preferredSpeaker(languageVoices, resolvedLanguage) : undefined;
      if (choice && (choice.model === DEFAULT_LOCAL_TTS_MODEL || await isLocalSttModelInstalled(modelsDir, choice.model))) {
        modelId = choice.model;
        speakerId = choice.speakerId;
      } else if (forLanguage && (forLanguage !== requestedModelId || switchKokoro)) {
        modelId = forLanguage;
        speakerId = getLocalTtsDefaultSpeaker(modelId, resolvedLanguage);
      }
    }
    const installed = await isLocalSttModelInstalled(modelsDir, modelId);
    if (!installed) {
      const state = downloadStates.get(modelId);
      if (state === 'error') {
        const message = downloadErrors.get(modelId) || 'Model download failed';
        downloadStates.delete(modelId);
        return {
          error: `Failed to download TTS model: ${message}`,
          retryable: true,
          reasonCode: 'model_download_failed',
        };
      }
      if (
        modelId === 'supertonic-3'
        || modelId === 'qwen3-tts-0.6b'
        || modelId.startsWith('piper-')
      ) {
        return {
          error: 'Install a matching voice in Voice settings.',
          retryable: false,
          reasonCode: 'models_missing',
        };
      }
      void startModelDownload(modelId);
      return {
        error: 'TTS model is downloading',
        retryable: true,
        reasonCode: 'model_download_in_progress',
      };
    }

    const spec = getLocalSttModelSpec(modelId);
    if (spec.bundle && (spec.type === 'supertonic' || spec.type === 'qwen')) {
      const python = spec.files.python;
      if (!python) throw new Error('Missing speech runtime');
      let engine = engines.get(modelId);
      if (!engine || engine.closed) {
        engine = createSpeechEngine(path.join(modelsDir, spec.extractedDir), python, spec.bundle);
        engines.set(modelId, engine);
      }
      const detected = resolvedLanguage ?? detectTextLanguage(languageSample || text).language;
      const target = spec.languages?.includes(detected) ? detected : 'en';
      const voice = spec.speakers?.[speakerId ?? 0] ?? spec.speakers?.[0] ?? '';
      const languageName = spec.type === 'qwen' ? qwenLanguages.get(target) ?? 'auto' : target;
      const audio = await engine.synthesize(text, speed, pitch, { voice, language: languageName });
      return { audio, format: 'audio/wav', modelId, language: resolvedLanguage };
    }

    const result = await workerClient.synthesizeSpeech({
      modelsDir,
      modelId,
      text,
      speakerId,
      speed,
    });
    return { audio: result.audio, format: result.format, modelId, language: resolvedLanguage };
  };

  const requestModelDownload = async (modelId: string | undefined, options: ModelDownloadRequestOptions = {}) => {
    if (!isLocalModelId(modelId)) {
      return { ok: false as const, error: 'Unknown model id' };
    }
    if (modelId === 'supertonic-3') {
      const accepted = options.acceptedLicense === SUPERTONIC_LICENSE_ID
        || (await readLicenseAcceptances(modelsDir))[modelId]?.license === SUPERTONIC_LICENSE_ID;
      if (!accepted) {
        return { ok: false as const, error: 'Accept the Supertonic 3 license in Voice settings.' };
      }
      if (options.acceptedLicense === SUPERTONIC_LICENSE_ID) {
        await saveLicenseAcceptance(modelsDir, modelId, SUPERTONIC_LICENSE_ID);
      }
    }
    if (await isLocalSttModelInstalled(modelsDir, modelId)) {
      return { ok: true as const, installed: true };
    }
    void startModelDownload(modelId, options.downloadSource);
    return { ok: true as const, installed: false };
  };

  const deleteModel = async (modelId: string | undefined) => {
    if (!isLocalModelId(modelId)) {
      return { ok: false, error: 'Unknown model id' };
    }
    if (downloadStates.get(modelId) === 'downloading') {
      return { ok: false, error: 'Model is downloading' };
    }
    const spec = getLocalSttModelSpec(modelId);
    engines.get(modelId)?.close();
    engines.delete(modelId);
    for (const dir of [spec.extractedDir, ...(spec.replacesDirs ?? [])]) {
      await rm(path.join(modelsDir, dir), { recursive: true, force: true });
    }
    downloadErrors.delete(modelId);
    return { ok: true };
  };

  const shutdown = async () => {
    for (const engine of engines.values()) engine.close();
    engines.clear();
    if (await workerClient.shutdown() === 'timed-out') throw new Error('Dictation worker did not exit after SIGKILL');
  };

  return {
    createSttSession,
    synthesizeSpeech,
    getStatus,
    requestModelDownload,
    deleteModel,
    shutdown,
  };
}
