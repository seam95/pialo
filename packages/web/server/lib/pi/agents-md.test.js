import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { registerAgentsMdRoutes } from './agents-md.js';

const ENDPOINT = '/api/behavior/agents-md';

let agentDir = '';

beforeEach(() => {
  agentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-pi-agents-md-'));
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterEach(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  fs.rmSync(agentDir, { recursive: true, force: true });
});

// Production parses this path in `registerCommonRequestMiddleware` with an
// 8 MiB envelope limit, so the route's own 1 MiB content check stays reachable.
const app = () => {
  const server = express();
  server.use(express.json({ limit: '8mb' }));
  registerAgentsMdRoutes(server);
  return server;
};

const file = (name) => path.join(agentDir, name);

describe('global AGENTS.md route', () => {
  test('reads the missing default path and creates the file on the first write', async () => {
    const missing = await request(app()).get(ENDPOINT).expect(200);
    expect(missing.body).toEqual({
      content: '',
      exists: false,
      path: file('AGENTS.md'),
    });

    await request(app()).put(ENDPOINT).send({ content: 'global rules\n', expectedContent: null }).expect(200);
    expect(fs.readFileSync(file('AGENTS.md'), 'utf8')).toBe('global rules\n');
    expect((await request(app()).get(ENDPOINT).expect(200)).body).toEqual({
      content: 'global rules\n',
      exists: true,
      path: file('AGENTS.md'),
    });
  });

  test('follows the file Pi loads first and leaves the shadowed one alone', async () => {
    fs.writeFileSync(file('AGENTS.md'), 'plain rules\n');
    fs.writeFileSync(file('AGENTS.override.md'), 'override rules\n');

    const read = await request(app()).get(ENDPOINT).expect(200);
    expect(read.body.path).toBe(file('AGENTS.override.md'));
    expect(read.body.content).toBe('override rules\n');

    await request(app()).put(ENDPOINT).send({
      content: 'new override\n',
      expectedContent: 'override rules\n',
    }).expect(200);
    expect(fs.readFileSync(file('AGENTS.override.md'), 'utf8')).toBe('new override\n');
    expect(fs.readFileSync(file('AGENTS.md'), 'utf8')).toBe('plain rules\n');
  });

  test('falls back to CLAUDE.md when no AGENTS file exists', async () => {
    fs.writeFileSync(file('CLAUDE.md'), 'claude rules\n');
    const read = await request(app()).get(ENDPOINT).expect(200);
    expect(read.body.path).toBe(file('CLAUDE.md'));
    expect(read.body.content).toBe('claude rules\n');
    await request(app()).put(ENDPOINT).send({
      content: 'updated claude\n',
      expectedContent: 'claude rules\n',
    }).expect(200);
    expect(fs.readFileSync(file('CLAUDE.md'), 'utf8')).toBe('updated claude\n');
    expect(fs.existsSync(file('AGENTS.md'))).toBe(false);
  });

  test('refuses a write when the file changed after the read', async () => {
    fs.writeFileSync(file('AGENTS.md'), 'first\n');
    await request(app()).put(ENDPOINT).send({
      content: 'mine\n',
      expectedContent: 'other editor\n',
    }).expect(409);
    expect(fs.readFileSync(file('AGENTS.md'), 'utf8')).toBe('first\n');
  });

  test('refuses to create a file that appeared after the read', async () => {
    await request(app()).put(ENDPOINT).send({
      content: 'mine\n',
      expectedContent: null,
    }).expect(200);
    fs.writeFileSync(file('AGENTS.override.md'), 'appeared\n');
    await request(app()).put(ENDPOINT).send({
      content: 'mine again\n',
      expectedContent: null,
    }).expect(409);
    expect(fs.readFileSync(file('AGENTS.override.md'), 'utf8')).toBe('appeared\n');
  });

  test('strips a BOM on read and writes the content the client sent back', async () => {
    fs.writeFileSync(file('AGENTS.md'), '\uFEFFwith bom\n');
    const read = await request(app()).get(ENDPOINT).expect(200);
    expect(read.body.content).toBe('with bom\n');
    await request(app()).put(ENDPOINT).send({
      content: 'without bom\n',
      expectedContent: 'with bom\n',
    }).expect(200);
    expect(fs.readFileSync(file('AGENTS.md'), 'utf8')).toBe('without bom\n');
  });

  test('rejects malformed bodies and content over 1 MiB without touching the file', async () => {
    fs.writeFileSync(file('AGENTS.md'), 'kept\n');
    for (const body of [{}, { content: 1, expectedContent: null }, { content: 'x' }, { content: 'x', expectedContent: 2 }]) {
      await request(app()).put(ENDPOINT).send(body).expect(400);
    }
    await request(app()).put(ENDPOINT).send({
      content: 'x'.repeat(1024 * 1024 + 1),
      expectedContent: 'kept\n',
    }).expect(413, { error: 'Content exceeds the 1 MiB limit' });
    expect(fs.readFileSync(file('AGENTS.md'), 'utf8')).toBe('kept\n');
  });

  test('saves a document at the 1 MiB limit and rejects one byte more', async () => {
    const exact = 'x'.repeat(1024 * 1024);
    await request(app()).put(ENDPOINT).send({ content: exact, expectedContent: null }).expect(200);
    await request(app()).put(ENDPOINT).send({
      content: `${exact}y`,
      expectedContent: exact,
    }).expect(413, { error: 'Content exceeds the 1 MiB limit' });
    expect(fs.readFileSync(file('AGENTS.md'), 'utf8')).toBe(exact);
  });

  test('writes through a symlinked context file', async () => {
    const shared = path.join(agentDir, 'shared-rules.md');
    fs.writeFileSync(shared, 'shared\n');
    fs.symlinkSync(shared, file('AGENTS.md'));

    await request(app()).put(ENDPOINT).send({
      content: 'updated\n',
      expectedContent: 'shared\n',
    }).expect(200);
    expect(fs.readFileSync(shared, 'utf8')).toBe('updated\n');
    expect(fs.lstatSync(file('AGENTS.md')).isSymbolicLink()).toBe(true);
  });
});
