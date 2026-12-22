import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [resources, arch] = process.argv.slice(2);
assert.equal(process.platform, 'win32');
assert.equal(process.arch, arch);
assert.ok(process.versions.electron);
const terminal = path.resolve(resources, 'app.asar/node_modules/@pialo/web/build/server/lib/terminal');
const { createTerminalRuntime } = await import(pathToFileURL(path.join(terminal, 'runtime.js')));
const runtime = createTerminalRuntime({
  app: { get() {}, post() {}, delete() {} },
  server: http.createServer(),
  fs,
  path,
  buildAugmentedPath: () => process.env.PATH,
  searchPathFor: () => process.env.ComSpec,
  isExecutable: fs.existsSync,
  isRequestOriginAllowed: () => true,
  rejectWebSocketUpgrade: () => {},
  TERMINAL_INPUT_WS_HEARTBEAT_INTERVAL_MS: 10000,
});
try {
  const session = await runtime.createSession({ cwd: process.cwd(), cols: 80, rows: 24 });
  assert.ok(session.sessionId);
  await runtime.closeSession(session.sessionId);
} finally {
  await runtime.shutdown();
}
