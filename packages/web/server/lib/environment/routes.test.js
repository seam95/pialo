import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { registerEnvironmentRoutes } from './routes.js';
import { createEnvironmentStore } from './store.js';

describe('environment routes', () => {
  let root;
  let store;
  let app;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tr-environment-routes-'));
    store = createEnvironmentStore({ filePath: path.join(root, 'environment.json') });
    app = express();
    app.use(express.json());
    registerEnvironmentRoutes(app, { store });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('stores user variables and never answers a value', async () => {
    const saved = await request(app).put('/api/environment').send({ variables: { API_TOKEN: 'secret-value' } });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ names: ['API_TOKEN'] });

    const read = await request(app).get('/api/environment');
    expect(read.body).toEqual({ names: ['API_TOKEN'] });
    expect(read.text).not.toContain('secret-value');
  });

  it('answers 400 for a malformed update', async () => {
    const response = await request(app).put('/api/environment').send({ variables: { 'BAD NAME': 'x' } });
    expect(response.status).toBe(400);
  });

  it('answers 500 when the stored file is broken instead of an empty list', async () => {
    fs.writeFileSync(path.join(root, 'environment.json'), 'broken');
    const response = await request(app).get('/api/environment');
    expect(response.status).toBe(500);
  });
});
