import { describe, it, expect, vi } from 'vitest';
import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';

import { createRelayService } from './service.js';

const makeService = (options = {}) => {
  // In-memory key store with a pre-seeded signing key so the service never
  // regenerates the serverId during the test.
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const keySlots = {
    signing: {
      privateJwk: privateKey.export({ format: 'jwk' }),
      publicJwk: publicKey.export({ format: 'jwk' }),
    },
  };
  let keyGeneration = 0;
  const relayKeyStore = {
    getOrCreate: async (slot, generate) => (keySlots[slot] ??= await generate()),
    reset: async () => {
      delete keySlots.signing;
      delete keySlots.encryption;
      keyGeneration += 1;
    },
    generation: () => keyGeneration,
  };
  let settings = {
    privateRelay: { enabled: true, relayUrl: 'wss://relay.example.test/ws' },
    ...options.settings,
  };
  const hostLock = {
    tryClaim: vi.fn(() => true),
    forceClaim: vi.fn(() => true),
    otherLiveClaimant: vi.fn(() => null),
    release: vi.fn(),
  };
  const service = createRelayService({
    crypto,
    readSettingsFromDiskMigrated: async () => settings,
    writeSettingsToDisk: async (next) => { settings = next; },
    relayKeyStore,
    getLocalPort: () => 0,
    hasRelayDemand: options.hasRelayDemand ?? (async () => true),
    hostLock,
    allowPassiveHost: options.allowPassiveHost,
    logger: { warn: () => {} },
  });
  return { service, hostLock, getSettings: () => settings };
};

describe('relay service identity reset', () => {
  it('gives this copy a new server id', async () => {
    const { service } = makeService();
    try {
      const before = await service.getServerId();
      await service.resetIdentity();
      const after = await service.getServerId();
      expect(after).not.toBe(before);
      expect((await service.getStatus()).serverId).toBe(after);
    } finally {
      service.stop();
    }
  });
});

describe('relay service without a configured URL', () => {
  it('stays disabled, never claims the host, and offers no pairing candidate', async () => {
    const { service, hostLock } = makeService({
      settings: { privateRelay: { enabled: true, relayUrl: '' } },
    });
    try {
      await service.startIfEnabled();
      await service.reconcile();

      const status = await service.getStatus();
      expect(status.relayUrl).toBe('');
      expect(status.state).toBe('disabled');
      expect(status.lastError).toContain('relay URL is not configured');
      expect(hostLock.tryClaim).not.toHaveBeenCalled();
      expect(hostLock.forceClaim).not.toHaveBeenCalled();

      expect(await service.getPairingCandidate()).toBeNull();
      await expect(service.ensureEnabledForPairing()).rejects.toThrow('relay URL is not configured');
    } finally {
      service.stop();
    }
  });
});

describe('relay service passive hosting', () => {
  it('never claims or starts the host passively when passive hosting is disabled', async () => {
    const { service, hostLock } = makeService({ allowPassiveHost: false });
    try {
      await service.startIfEnabled();
      let status = await service.getStatus();
      expect(status.state).toBe('standby');
      expect(hostLock.tryClaim).not.toHaveBeenCalled();
      expect(hostLock.forceClaim).not.toHaveBeenCalled();

      await service.reconcile();
      status = await service.getStatus();
      expect(status.state).toBe('standby');
      expect(status.lastError).toContain('passive relay hosting is disabled');
      expect(hostLock.tryClaim).not.toHaveBeenCalled();
    } finally {
      service.stop();
    }
  });


  it('force-claims for an explicit pairing even when passive hosting is disabled', async () => {
    const { service, hostLock } = makeService({ allowPassiveHost: false });
    try {
      const candidate = await service.ensureEnabledForPairing();
      expect(candidate?.type).toBe('relay');
      expect(hostLock.forceClaim).toHaveBeenCalled();
    } finally {
      service.stop();
    }
  });
});

describe('relay service pinned PIALO_RELAY_URL', () => {
  it('reports relayUrlLocked and rejects overriding or invalid relayUrl with 403', async () => {
    const previous = process.env.PIALO_RELAY_URL;
    process.env.PIALO_RELAY_URL = 'wss://pinned.example/ws';
    const { service, getSettings } = makeService({
      settings: { privateRelay: { enabled: false, relayUrl: 'wss://stored.example/ws' } },
    });
    const app = express();
    service.registerRoutes(app);
    try {
      const status = await request(app).get('/api/pialo/relay/status').expect(200);
      expect(status.body.relayUrl).toBe('wss://pinned.example/ws');
      expect(status.body.relayUrlLocked).toBe(true);

      await request(app).post('/api/pialo/relay/enable').send({ relayUrl: 'wss://other.example/ws' }).expect(403);
      await request(app).post('/api/pialo/relay/enable').send({ relayUrl: 'not-a-url' }).expect(403);
      expect(getSettings().privateRelay.relayUrl).toBe('wss://stored.example/ws');
    } finally {
      service.stop();
      if (previous === undefined) delete process.env.PIALO_RELAY_URL;
      else process.env.PIALO_RELAY_URL = previous;
    }
  });
});
