import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';

import { createDictationService, languageVoicesSchema, preferredSpeaker } from './service.js';
import { DictationWorkerClient } from './local/worker-client.js';
import { getLocalSttModelSpec } from './local/model-catalog.js';
import { SUPERTONIC_LICENSE_ID } from './local/speech-models.js';

async function installModel(modelsDir, modelId, dirName = getLocalSttModelSpec(modelId).extractedDir) {
  const spec = getLocalSttModelSpec(modelId);
  const dir = path.join(modelsDir, dirName);
  await mkdir(dir, { recursive: true });
  for (const file of spec.requiredFiles) {
    const target = path.join(dir, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, 'x');
  }
}

describe('dictation model choice', () => {
  let modelsDir;
  let service;

  beforeEach(async () => {
    modelsDir = await mkdtemp(path.join(os.tmpdir(), 'tr-dictation-'));
    service = createDictationService({ modelsDir });
  });

  afterEach(async () => {
    service.shutdown();
    await rm(modelsDir, { recursive: true, force: true });
  });

  const activeModel = async (localModel) => (await service.getStatus({ provider: 'local', localModel })).activeModel;

  it('uses Parakeet Ultra when nobody picked a model', async () => {
    expect(await activeModel('')).toBe('parakeet-ultra-int8');
  });

  it('keeps Parakeet v3 for someone who picked nothing until Ultra is installed', async () => {
    await installModel(modelsDir, 'parakeet-tdt-0.6b-v3-int8');
    expect(await activeModel('')).toBe('parakeet-tdt-0.6b-v3-int8');
    await installModel(modelsDir, 'parakeet-ultra-int8');
    expect(await activeModel('')).toBe('parakeet-ultra-int8');
  });

  it('keeps Parakeet v3 for someone who picked it', async () => {
    await installModel(modelsDir, 'parakeet-tdt-0.6b-v3-int8');
    await installModel(modelsDir, 'parakeet-ultra-int8');
    expect(await activeModel('parakeet-tdt-0.6b-v3-int8')).toBe('parakeet-tdt-0.6b-v3-int8');
  });

  it('keeps Parakeet v2 for someone who has it installed and picked nothing', async () => {
    await installModel(modelsDir, 'parakeet-tdt-0.6b-v2-int8');
    expect(await activeModel('')).toBe('parakeet-tdt-0.6b-v2-int8');
    expect(await activeModel('whisper-base-int8')).toBe('parakeet-tdt-0.6b-v2-int8');
  });

  it('uses the picked model even when v2 is installed', async () => {
    await installModel(modelsDir, 'parakeet-tdt-0.6b-v2-int8');
    expect(await activeModel('qwen3-asr-0.6b-int8')).toBe('qwen3-asr-0.6b-int8');
  });

  it('keeps dictating on the earlier Ultra build until the current one is installed', async () => {
    const [earlierBuild] = getLocalSttModelSpec('parakeet-ultra-int8').replacesDirs;
    await installModel(modelsDir, 'parakeet-ultra-int8', earlierBuild);
    const status = await service.getStatus({ provider: 'local', localModel: '' });
    expect(status.activeModel).toBe('parakeet-ultra-int8');
    expect(status.available).toBe(true);
    expect(status.models.find((entry) => entry.id === 'parakeet-ultra-int8')?.downloadError).toBeNull();
  });

  it('applies matching installed speakers in auto mode and ignores invalid or manual overrides', async () => {
    const model = 'kokoro-multi-lang-v1_1';
    expect(preferredSpeaker([{ language: 'zh', model, speakerId: 0 }], 'zh')).toBeUndefined();
    expect(preferredSpeaker([{ language: 'en', model, speakerId: 58 }], 'en')).toBeUndefined();
    expect(preferredSpeaker([{ language: 'zh', model, speakerId: 103 }], 'zh')).toBeUndefined();
    expect(languageVoicesSchema.safeParse([{ language: 'zh', model, speakerId: -1 }]).success).toBe(false);

    const speak = vi.spyOn(DictationWorkerClient.prototype, 'synthesizeSpeech').mockResolvedValue({
      audio: Buffer.alloc(64),
      format: 'audio/wav',
    });
    try {
      await service.synthesizeSpeech({
        text: '这是测试。',
        model: 'kokoro-en-v0_19',
        speakerId: 0,
        language: 'auto',
        languageVoices: [{ language: 'zh', model, speakerId: 58 }],
      });
      await service.shutdown();
      expect(speak).not.toHaveBeenCalled();

      const freshDir = await mkdtemp(path.join(os.tmpdir(), 'tr-dictation-installed-'));
      const freshService = createDictationService({ modelsDir: freshDir });
      try {
        await installModel(freshDir, model);
        const languageVoices = [{ language: 'zh', model, speakerId: 58 }];
        await freshService.synthesizeSpeech({ text: '这是中文回复。', model, speakerId: 3, language: 'auto', languageVoices });
        expect(speak).toHaveBeenLastCalledWith(expect.objectContaining({ modelId: model, speakerId: 58 }));

        await freshService.synthesizeSpeech({ text: '这是中文回复。', model, speakerId: 3, languageVoices });
        expect(speak).toHaveBeenLastCalledWith(expect.objectContaining({ modelId: model, speakerId: 3 }));

        await freshService.synthesizeSpeech({
          text: '这是中文回复。',
          model,
          speakerId: 3,
          language: 'auto',
          languageSample: 'The file is ready.',
          languageVoices,
        });
        expect(speak).toHaveBeenLastCalledWith(expect.objectContaining({ modelId: model, speakerId: 0 }));
      } finally {
        await freshService.shutdown();
        await rm(freshDir, { recursive: true, force: true });
      }
    } finally {
      speak.mockRestore();
    }
  });

  it('requires license acceptance for supertonic-3, persists it, and never silently downloads new TTS or Piper models', async () => {
    const refused = await service.requestModelDownload('supertonic-3');
    expect(refused).toEqual({
      ok: false,
      error: 'Accept the Supertonic 3 license in Voice settings.',
    });

    const missingSupertonic = await service.synthesizeSpeech({
      text: 'Hello there',
      model: 'supertonic-3',
      speakerId: 0,
    });
    expect(missingSupertonic).toMatchObject({
      reasonCode: 'models_missing',
      retryable: false,
    });

    const missingQwen = await service.synthesizeSpeech({
      text: '你好',
      model: 'qwen3-tts-0.6b',
      speakerId: 2,
    });
    expect(missingQwen).toMatchObject({
      reasonCode: 'models_missing',
      retryable: false,
    });

    const missingPiper = await service.synthesizeSpeech({
      text: 'Привіт',
      model: 'piper-uk_UA-lada-x_low',
      speakerId: 0,
    });
    expect(missingPiper).toMatchObject({
      reasonCode: 'models_missing',
      retryable: false,
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network disabled'));
    try {
      const accepted = await service.requestModelDownload('supertonic-3', {
        acceptedLicense: SUPERTONIC_LICENSE_ID,
        downloadSource: 'modelscope',
      });
      expect(accepted).toEqual({ ok: true, installed: false });
      const raw = await readFile(path.join(modelsDir, '.license-acceptances.json'), 'utf8');
      const parsed = JSON.parse(raw);
      expect(parsed['supertonic-3'].license).toBe(SUPERTONIC_LICENSE_ID);

      const status = await service.getStatus({ provider: 'local' });
      const supertonic = status.ttsModels.find((entry) => entry.id === 'supertonic-3');
      expect(supertonic?.licenseAccepted).toBe(true);
      expect(supertonic?.downloadBytes).toBeGreaterThan(0);
      expect(supertonic?.speakers).toHaveLength(10);
      expect(status.defaultDownloadSource).toBe('huggingface');

      expect(preferredSpeaker([{ language: 'zh', model: 'qwen3-tts-0.6b', speakerId: 2 }], 'zh'))
        .toEqual({ language: 'zh', model: 'qwen3-tts-0.6b', speakerId: 2 });
      expect(preferredSpeaker([{ language: 'zh', model: 'qwen3-tts-0.6b', speakerId: 99 }], 'zh'))
        .toBeUndefined();
      expect(preferredSpeaker([{ language: 'en', model: 'supertonic-3', speakerId: 9 }], 'en'))
        .toEqual({ language: 'en', model: 'supertonic-3', speakerId: 9 });
      expect(preferredSpeaker([{ language: 'en', model: 'supertonic-3', speakerId: 10 }], 'en'))
        .toBeUndefined();

      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalled();
      });
      expect(String(fetchMock.mock.calls[0][0])).toContain('https://modelscope.cn/');
      const retryAccepted = await service.requestModelDownload('supertonic-3');
      expect(retryAccepted).toEqual({ ok: true, installed: false });
      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(2);
      });
      await vi.waitFor(async () => {
        const afterRetry = await service.getStatus({ provider: 'local' });
        expect(afterRetry.ttsModels.find((entry) => entry.id === 'supertonic-3')?.downloading).toBe(false);
      });
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('prefers an already-installed TTS model matching the detected language in auto mode', async () => {
    await installModel(modelsDir, 'supertonic-3');
    const spy = vi.spyOn(await import('./local/speech-engine.js'), 'createSpeechEngine').mockReturnValue({
      close: () => {},
      get closed() { return false; },
      synthesize: async () => Buffer.from('RIFF'),
    });
    try {
      const result = await service.synthesizeSpeech({
        text: 'Привіт, як справи?',
        model: 'kokoro-en-v0_19',
        speakerId: 0,
        language: 'auto',
      });
      expect(result).toMatchObject({ modelId: 'supertonic-3', language: 'uk', format: 'audio/wav' });
    } finally {
      spy.mockRestore();
    }
  });
});
