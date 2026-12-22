import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  buildDockerHealthUrl,
  matchesDockerHealthResponse,
  parseDockerHealthTarget,
  publishDockerHealthTarget,
} from './docker-health-target.js';

describe('docker health target', () => {
  const tempDirs = [];
  const servers = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await new Promise((resolve) => servers.pop().close(resolve));
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
  });

  it('publishes bound loopback target metadata with mode 0600', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pialo-health-target-'));
    tempDirs.push(dir);
    const targetPath = path.join(dir, 'container-server');
    const server = http.createServer((_req, res) => res.end('ok'));
    servers.push(server);

    const instanceId = publishDockerHealthTarget(server, targetPath);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    const target = parseDockerHealthTarget(fs.readFileSync(targetPath, 'utf8'));
    expect(target.instanceId).toBe(instanceId);
    expect(buildDockerHealthUrl(target)).toBe(`http://127.0.0.1:${target.port}/health`);
    expect(matchesDockerHealthResponse({ status: 'ok', runtime: 'web', containerInstanceId: instanceId }, target)).toBe(true);
    expect(matchesDockerHealthResponse({ status: 'ok', runtime: 'web', containerInstanceId: 'other' }, target)).toBe(false);
    expect(matchesDockerHealthResponse({ status: 'error', runtime: 'web', containerInstanceId: instanceId }, target)).toBe(false);
  });

  it('maps wildcard listen addresses to loopback and rejects malformed targets', () => {
    expect(buildDockerHealthUrl({ address: '0.0.0.0', port: 3100, instanceId: 'id-1' })).toBe('http://127.0.0.1:3100/health');
    expect(buildDockerHealthUrl({ address: '::', port: 3100, instanceId: 'id-1' })).toBe('http://[::1]:3100/health');
    expect(parseDockerHealthTarget(JSON.stringify({ address: '127.0.0.1', port: 0, instanceId: 'x' }))).toBeNull();
    expect(parseDockerHealthTarget(JSON.stringify({ address: '', port: 3100, instanceId: 'x' }))).toBeNull();
    expect(parseDockerHealthTarget('not-json')).toBeNull();
  });
});
