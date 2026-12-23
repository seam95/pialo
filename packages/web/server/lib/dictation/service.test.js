import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';

import { createDictationService, languageVoicesSchema, preferredSpeaker } from './service.js';
import { DictationWorkerClient } from './local/worker-client.js';
import { getLocalSttModelSpec } from './local/model-catalog.js';

async function installModel(modelsDir, modelId, dirName = getLocalSttModelSpec(modelId).extractedDir) {
  const spec = getLocalSttModelSpec(modelId);
  const dir = path.join(modelsDir, dirName);
  await mkdir(dir, { recursive: true });
  for (const file of spec.requiredFiles) {
    await writeFile(path.join(dir, file), 'x');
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
});
