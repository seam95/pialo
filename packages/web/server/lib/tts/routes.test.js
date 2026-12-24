import { describe, expect, it, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerTtsRoutes, speechVoiceHeaderValue } from './routes.js';
import { normalizeCustomOpenAIBaseURL } from './base-url.js';

const createApp = (sayTTSCapability = null) => {
  const app = express();
  app.use(express.json());
  registerTtsRoutes(app, {
    resolveApiKey: async () => 'sk-test',
    sayTTSCapability,
  });
  return app;
};

describe('tts routes', () => {
  it('waits for the authoritative macOS say capability', async () => {
    let resolveCapability;
    const capability = new Promise((resolve) => {
      resolveCapability = resolve;
    });
    const pending = request(createApp(capability)).get('/api/tts/say/status');

    resolveCapability({ available: true, voices: [{ name: 'Samantha', locale: 'en_US' }] });

    const response = await pending;
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      available: true,
      voices: [{ name: 'Samantha', locale: 'en_US' }],
    });
  });

  it('switches the say voice to the language of the text when asked to', async () => {
    const capability = Promise.resolve({
      available: true,
      voices: [
        { name: 'Samantha', locale: 'en_US' },
        { name: 'Lesya', locale: 'uk_UA' },
        { name: 'Lesya (Enhanced)', locale: 'uk_UA' },
      ],
    });
    const app = createApp(capability);
    const response = await request(app)
      .post('/api/tts/say/speak')
      .send({ text: 'Привіт! Це відповідь українською мовою, і вона досить довга.', voice: 'Samantha', language: 'auto' });

    // On macOS the route synthesizes; elsewhere it refuses before running say.
    // Either way the chosen voice must be the Ukrainian one when the platform
    // allows the request to proceed.
    if (process.platform === 'darwin') {
      expect(response.status).toBe(200);
      expect(response.headers['x-speech-voice']).toBe('Lesya%20(Enhanced)');
      expect(response.headers['x-speech-language']).toBe('uk');
    } else {
      expect(response.status).toBe(503);
    }
  });

  it.runIf(process.platform === 'darwin')('applies matching saved say voice in auto mode and ignores it on manual previews', async () => {
    const capability = Promise.resolve({
      available: true,
      voices: [
        { name: 'Samantha', locale: 'en_US' },
        { name: 'Lesya', locale: 'uk_UA' },
        { name: 'Lesya (Enhanced)', locale: 'uk_UA' },
      ],
    });
    const app = createApp(capability);
    const preferred = await request(app)
      .post('/api/tts/say/speak')
      .send({
        text: 'Привіт! Це відповідь українською мовою.',
        voice: 'Samantha',
        language: 'auto',
        languageVoices: [{ language: 'uk', voice: 'Lesya' }],
      });
    expect(preferred.status).toBe(200);
    expect(preferred.headers['x-speech-voice']).toBe('Lesya');

    const mismatched = await request(app)
      .post('/api/tts/say/speak')
      .send({
        text: 'Привіт! Це відповідь українською мовою.',
        voice: 'Samantha',
        language: 'auto',
        languageVoices: [{ language: 'uk', voice: 'Samantha' }],
      });
    expect(mismatched.status).toBe(200);
    expect(mismatched.headers['x-speech-voice']).toBe('Lesya%20(Enhanced)');

    const manual = await request(app)
      .post('/api/tts/say/speak')
      .send({
        text: 'Привіт! Це відповідь українською мовою.',
        voice: 'Samantha',
        languageVoices: [{ language: 'uk', voice: 'Lesya' }],
      });
    expect(manual.status).toBe(200);
    expect(manual.headers['x-speech-voice']).toBe('Samantha');
  });

  it('keeps localized say voice names HTTP-header-safe', () => {
    const encoded = speechVoiceHeaderValue('Milena (Русский (Россия))');
    // Header values must stay printable ASCII or Node rejects the response outright.
    expect(encoded).toMatch(/^[\x21-\x7E]*$/);
    expect(decodeURIComponent(encoded)).toBe('Milena (Русский (Россия))');
    expect(speechVoiceHeaderValue('Samantha')).toBe('Samantha');
  });

  it('returns local note fallback while model summarization is retired', async () => {
    const response = await request(createApp())
      .post('/api/text/summarize')
      .send({
        text: 'First sentence. Second sentence with the useful insight.',
        threshold: 0,
        maxLength: 100,
        mode: 'note',
      });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      summary: 'First sentence.',
      summarized: false,
      reason: 'Model summarization provider unavailable',
    });
  });

  it('keeps notification fallback behavior without calling zen', async () => {
    const response = await request(createApp())
      .post('/api/text/summarize')
      .send({
        text: 'Notification text that should fall back cleanly.',
        threshold: 0,
        maxLength: 100,
        mode: 'notification',
      });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      summary: 'Notification text that should fall back cleanly.',
      summarized: false,
      reason: 'Model summarization provider unavailable',
    });
  });

  it('uses the default summary limits for limits that are not numbers', async () => {
    const response = await request(createApp())
      .post('/api/text/summarize')
      .send({ text: 'A short sentence.', threshold: '5', maxLength: null });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      summary: 'A short sentence.',
      summarized: false,
      reason: 'Text under threshold',
    });

    const numeric = await request(createApp())
      .post('/api/text/summarize')
      .send({ text: 'A short sentence.', threshold: 5 });
    expect(numeric.body.reason).toBe('Model summarization provider unavailable');

    const note = await request(createApp())
      .post('/api/text/summarize')
      .send({ text: 'A short sentence.', maxLength: null, mode: 'note' });
    expect(note.body.summary).not.toBe('');
  });

  it.runIf(process.platform === 'darwin')('never hands the say voice or rate to a shell', async () => {
    const marker = path.join(os.tmpdir(), `pialo-say-injection-${process.pid}-${Date.now()}`);
    const app = createApp(Promise.resolve({ available: true, voices: [] }));
    await request(app).post('/api/tts/say/speak').send({ text: 'Hi', voice: `Samantha" ; touch ${marker} ; echo "` });
    await request(app).post('/api/tts/say/speak').send({ text: 'Hi', rate: `200 ; touch ${marker}` });
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('rejects a custom speech endpoint path that is a URL', async () => {
    const response = await request(createApp())
      .post('/api/tts/speak')
      .send({
        text: 'Hello',
        apiKey: 'sk-test',
        baseURL: 'http://127.0.0.1:9/v1',
        endpointPath: 'https://example.com/v1/audio/speech',
      });

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/path, not a URL/i);
  });

  it('forwards the custom speech endpoint path to the upstream server', async () => {
    let seenUrl;
    const upstream = createServer((upstreamRequest, upstreamResponse) => {
      seenUrl = upstreamRequest.url;
      upstreamResponse.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      upstreamResponse.end(Buffer.from('custom-path'));
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');

    try {
      const baseURL = `http://127.0.0.1:${upstream.address().port}/v1`;
      const response = await request(createApp())
        .post('/api/tts/speak')
        .send({ text: 'Hello', model: 'custom-tts', voice: 'coral', baseURL, endpointPath: '/custom/speech' });

      expect(response.status).toBe(200);
      expect(Buffer.from(response.body)).toEqual(Buffer.from('custom-path'));
      expect(seenUrl).toBe('/v1/custom/speech');
    } finally {
      upstream.close();
      upstream.closeAllConnections();
    }
  });

  it('rejects a custom transcription endpoint path on the stt route', async () => {
    const response = await request(createApp())
      .post('/api/stt/transcribe')
      .set('Content-Type', 'audio/wav')
      .set('X-Base-URL', 'http://127.0.0.1:9/v1')
      .set('X-Endpoint-Path', '/speech_to_text?trace=1')
      .send(Buffer.from('audio'));

    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/query or fragment/i);
  });

  it('forwards the custom transcription endpoint path to the upstream server', async () => {
    let seenUrl;
    const upstream = createServer((upstreamRequest, upstreamResponse) => {
      seenUrl = upstreamRequest.url;
      upstreamResponse.writeHead(200, { 'Content-Type': 'application/json' });
      upstreamResponse.end(JSON.stringify({ text: 'custom path transcript' }));
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');

    try {
      const baseURL = `http://127.0.0.1:${upstream.address().port}/v1`;
      const response = await request(createApp())
        .post('/api/stt/transcribe')
        .set('Content-Type', 'audio/wav')
        .set('X-Base-URL', baseURL)
        .set('X-Model', 'whisper-1')
        .set('X-Endpoint-Path', '/speech_to_text')
        .send(Buffer.from('audio'));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ transcript: 'custom path transcript' });
      expect(seenUrl).toBe('/v1/speech_to_text');
    } finally {
      upstream.close();
      upstream.closeAllConnections();
    }
  });
  it('uses only the dedicated STT credentials for a compatible upstream', async () => {
    const seen = [];
    const upstream = createServer((upstreamRequest, upstreamResponse) => {
      seen.push(upstreamRequest.headers);
      upstreamResponse.writeHead(200, { 'Content-Type': 'application/json' });
      upstreamResponse.end(JSON.stringify({ text: 'transcript' }));
    });
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    vi.stubEnv('OPENAI_CUSTOM_HEADERS', 'Authorization: Bearer provider-fixture\nX-Provider-Credential: provider-fixture');
    try {
      const baseURL = `http://127.0.0.1:${upstream.address().port}/v1`;
      const withPairing = await request(createApp())
        .post('/api/stt/transcribe')
        .set('Content-Type', 'audio/wav')
        .set('Authorization', 'Bearer pialo_secret')
        .set('X-Base-URL', baseURL)
        .send(Buffer.from('audio'));
      const withClientKey = await request(createApp())
        .post('/api/stt/transcribe')
        .set('Content-Type', 'audio/wav')
        .set('X-STT-API-Key', 'sk-client')
        .set('X-Base-URL', baseURL)
        .send(Buffer.from('audio'));

      expect(withPairing.status).toBe(200);
      expect(withClientKey.status).toBe(200);
      expect(seen[0].authorization).toBeUndefined();
      expect(seen[1].authorization).toBe('Bearer sk-client');
      expect(seen.every((headers) => headers['x-provider-credential'] === undefined)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      upstream.close();
      upstream.closeAllConnections();
    }
  });
});

describe('normalizeCustomOpenAIBaseURL', () => {
  const originalRuntime = process.env.PIALO_RUNTIME;
  const originalAllowRemote = process.env.PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS;

  afterEach(() => {
    // Restore env vars after each test
    if (originalRuntime === undefined) {
      delete process.env.PIALO_RUNTIME;
    } else {
      process.env.PIALO_RUNTIME = originalRuntime;
    }
    if (originalAllowRemote === undefined) {
      delete process.env.PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS;
    } else {
      process.env.PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS = originalAllowRemote;
    }
  });

  it('rejects remote URLs when PIALO_RUNTIME is not set (web)', () => {
    delete process.env.PIALO_RUNTIME;
    delete process.env.PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS;

    const result = normalizeCustomOpenAIBaseURL('https://my-tts-server.example.com/v1');
    expect(result.error).toMatch(/Remote custom server URLs are disabled/);
    expect(result.value).toBeUndefined();
  });

  it('allows remote URLs when PIALO_RUNTIME is desktop', () => {
    process.env.PIALO_RUNTIME = 'desktop';
    delete process.env.PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS;

    const result = normalizeCustomOpenAIBaseURL('https://my-tts-server.example.com/v1');
    expect(result.error).toBeUndefined();
    expect(result.value).toBe('https://my-tts-server.example.com/v1');
  });

  it('allows remote URLs when PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS is true', () => {
    delete process.env.PIALO_RUNTIME;
    process.env.PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS = 'true';

    const result = normalizeCustomOpenAIBaseURL('https://my-tts-server.example.com/v1');
    expect(result.error).toBeUndefined();
    expect(result.value).toBe('https://my-tts-server.example.com/v1');
  });

  it('allows localhost URLs regardless of runtime', () => {
    delete process.env.PIALO_RUNTIME;
    delete process.env.PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS;

    const result = normalizeCustomOpenAIBaseURL('http://localhost:8880/v1');
    expect(result.error).toBeUndefined();
    expect(result.value).toBe('http://localhost:8880/v1');
  });

  it('strips query strings and trailing slashes', () => {
    process.env.PIALO_RUNTIME = 'desktop';

    const result = normalizeCustomOpenAIBaseURL('https://my-server.com/v1/?key=123');
    expect(result.value).toBe('https://my-server.com/v1');
  });

  it('denies remote URLs on desktop when env var is explicitly false', () => {
    process.env.PIALO_RUNTIME = 'desktop';
    process.env.PIALO_ALLOW_REMOTE_OPENAI_COMPAT_URLS = 'false';

    const result = normalizeCustomOpenAIBaseURL('https://my-tts-server.example.com/v1');
    expect(result.error).toMatch(/Remote custom server URLs are disabled/);
    expect(result.value).toBeUndefined();
  });
});

  it('rejects form-encoded speech requests before parsing text', async () => {
    for (const pathname of ['/api/tts/speak', '/api/tts/say/speak']) {
      const response = await request(createApp(Promise.resolve({ available: true, voices: [] })))
        .post(pathname)
        .type('form')
        .send({ text: 'Hello' });
      expect(response.status).toBe(415);
      expect(response.body).toEqual({ error: 'Send the speech request as JSON' });
    }
  });

  it.runIf(process.platform === 'darwin')('separates option-like text from say arguments with --', async () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-say-bin-'));
    const argsFile = path.join(bin, 'args.txt');
    const sayPath = path.join(bin, 'say');
    fs.writeFileSync(sayPath, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(argsFile)}\nout=""\nwhile [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then out="$2"; fi; shift; done\nprintf 'audio' > "$out"\n`);
    fs.chmodSync(sayPath, 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin}:${previousPath}`;
    try {
      const response = await request(createApp(Promise.resolve({ available: true, voices: [] })))
        .post('/api/tts/say/speak')
        .send({ text: '-o /tmp/evil' });

      expect(response.status).toBe(200);
      const args = fs.readFileSync(argsFile, 'utf8').split('\n');
      const separator = args.indexOf('--');
      expect(separator).toBeGreaterThan(-1);
      expect(args[separator + 1]).toBe('-o /tmp/evil');
    } finally {
      process.env.PATH = previousPath;
      fs.rmSync(bin, { recursive: true, force: true });
    }
  });
