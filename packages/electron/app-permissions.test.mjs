import assert from 'node:assert/strict';
import test from 'node:test';

import { keepCameraFromAppWindows } from './app-permissions.mjs';

test('app windows get no camera and keep the microphone and other permissions', () => {
  const handlers = {};
  const logged = [];
  keepCameraFromAppWindows({
    session: {
      setPermissionRequestHandler: (handler) => { handlers.request = handler; },
      setPermissionCheckHandler: (handler) => { handlers.check = handler; },
    },
    log: { info: (line) => logged.push(line) },
  });
  const request = (permission, details) => {
    let answer;
    handlers.request(null, permission, (value) => { answer = value; }, details);
    return answer;
  };

  assert.equal(request('media', { mediaTypes: ['video'] }), false);
  assert.equal(request('media', { mediaTypes: ['audio', 'video'] }), false);
  assert.equal(request('media', { mediaTypes: ['audio'] }), true);
  assert.equal(request('notifications', {}), true);
  assert.equal(handlers.check(null, 'media', 'app://ui', { mediaType: 'video' }), false);
  assert.equal(handlers.check(null, 'media', 'app://ui', { mediaType: 'audio' }), true);
  assert.equal(handlers.check(null, 'clipboard-sanitized-write', 'app://ui', {}), true);
  assert.equal(logged.length, 2);
});
