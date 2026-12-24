import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';

import { createKeepAwake, watchLocalWork } from './keep-awake.mjs';

const createBlocker = () => {
  let nextId = 1;
  const started = new Set();
  const starts = [];
  return {
    starts,
    start(kind) {
      const id = nextId++;
      started.add(id);
      starts.push(kind);
      return id;
    },
    stop(id) {
      started.delete(id);
    },
    isStarted: (id) => started.has(id),
  };
};

const createPower = (onBattery = false) => {
  const emitter = new EventEmitter();
  emitter.onBattery = onBattery;
  emitter.isOnBatteryPower = () => emitter.onBattery;
  return emitter;
};

describe('createKeepAwake', () => {
  it('migrates legacy desktopKeepAwakeEnabled=true to working and defaults new users to off', () => {
    const blockerA = createBlocker();
    const keepAwakeA = createKeepAwake({ blocker: blockerA, power: createPower(), watch: () => () => {}, save: async () => {}, platform: 'darwin' });
    keepAwakeA.start({ desktopKeepAwakeEnabled: true });
    assert.deepEqual(keepAwakeA.status(), { supported: true, supportsPowerSource: true, mode: 'working', active: false });
    keepAwakeA.dispose();

    const blockerB = createBlocker();
    const keepAwakeB = createKeepAwake({ blocker: blockerB, power: createPower(), watch: () => () => {}, save: async () => {}, platform: 'darwin' });
    keepAwakeB.start({});
    assert.deepEqual(keepAwakeB.status(), { supported: true, supportsPowerSource: true, mode: 'off', active: false });
    keepAwakeB.dispose();
  });

  it('handles power-source modes on darwin/win32 and falls back on linux', async () => {
    const power = createPower(true);
    const blocker = createBlocker();
    const keepAwake = createKeepAwake({ blocker, power, watch: () => () => {}, save: async () => {}, platform: 'win32' });
    keepAwake.start({ desktopKeepAwakeMode: 'plugged' });
    assert.equal(keepAwake.status().active, false);
    power.onBattery = false;
    power.emit('on-ac');
    assert.equal(keepAwake.status().active, true);
    power.onBattery = true;
    power.emit('on-battery');
    assert.equal(keepAwake.status().active, false);
    keepAwake.dispose();

    const linuxA = createKeepAwake({ blocker: createBlocker(), power: createPower(), watch: () => () => {}, save: async () => {}, platform: 'linux' });
    linuxA.start({ desktopKeepAwakeMode: 'working-or-plugged' });
    assert.deepEqual(linuxA.status(), { supported: true, supportsPowerSource: false, mode: 'working', active: false });
    await assert.rejects(() => linuxA.set('plugged'), /Invalid keep-awake mode/);
    linuxA.dispose();

    const linuxB = createKeepAwake({ blocker: createBlocker(), power: createPower(), watch: () => () => {}, save: async () => {}, platform: 'linux' });
    linuxB.start({ desktopKeepAwakeMode: 'plugged' });
    assert.equal(linuxB.status().mode, 'off');
    linuxB.dispose();
  });

  it('holds awake during work, releases after idle grace, and rewatches on resume', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const blocker = createBlocker();
    const power = createPower(true);
    const reports = [];
    let stops = 0;
    const keepAwake = createKeepAwake({
      blocker,
      power,
      watch: (report) => {
        reports.push(report);
        return () => { stops += 1; };
      },
      save: async () => {},
      platform: 'darwin',
    });
    keepAwake.start({ desktopKeepAwakeMode: 'working' });
    reports[0](true);
    assert.equal(keepAwake.status().active, true);
    reports[0](false);
    t.mock.timers.tick(4_999);
    assert.equal(keepAwake.status().active, true);
    t.mock.timers.tick(1);
    assert.equal(keepAwake.status().active, false);

    reports[0](true);
    assert.equal(keepAwake.status().active, true);
    power.emit('resume');
    assert.equal(stops, 1);
    assert.equal(reports.length, 2);
    t.mock.timers.tick(30_000);
    assert.equal(keepAwake.status().active, false);
    keepAwake.dispose();
  });

  it('persists mode and keeps legacy boolean true for non-off modes', async () => {
    const saved = {};
    const keepAwake = createKeepAwake({
      blocker: createBlocker(),
      power: createPower(),
      watch: () => () => {},
      save: async (mutate) => { mutate(saved); },
      platform: 'darwin',
    });
    keepAwake.start({});
    const result = await keepAwake.set('always');
    assert.equal(result.mode, 'always');
    assert.equal(result.active, true);
    assert.deepEqual(saved, { desktopKeepAwakeMode: 'always', desktopKeepAwakeEnabled: true });
    await keepAwake.set('off');
    assert.deepEqual(saved, { desktopKeepAwakeMode: 'off', desktopKeepAwakeEnabled: false });
    keepAwake.dispose();
  });

  it('ignores repeated start calls without duplicating power listeners or resetting mode', async () => {
    const power = createPower();
    const keepAwake = createKeepAwake({
      blocker: createBlocker(),
      power,
      watch: () => () => {},
      save: async () => {},
      platform: 'darwin',
    });
    keepAwake.start({});
    await keepAwake.set('always');
    keepAwake.start({ desktopKeepAwakeMode: 'off' });
    assert.equal(keepAwake.status().mode, 'always');
    assert.equal(power.listenerCount('on-ac'), 1);
    assert.equal(power.listenerCount('on-battery'), 1);
    assert.equal(power.listenerCount('resume'), 1);
    keepAwake.dispose();
    assert.equal(power.listenerCount('on-ac'), 0);
    assert.equal(power.listenerCount('on-battery'), 0);
    assert.equal(power.listenerCount('resume'), 0);
  });
});

describe('watchLocalWork', () => {
  it('decodes state bytes, ignores heartbeats, and backs off on 403 responses', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const requests = [];
    const seen = [];
    const getRequest = (url, options, callback) => {
      const req = new EventEmitter();
      req.url = url.toString();
      req.headers = options.headers;
      req.destroyed = false;
      req.destroy = () => {
        if (req.destroyed) return;
        req.destroyed = true;
        req.emit('close');
      };
      req.respond = (statusCode, contentType) => {
        const res = new EventEmitter();
        res.statusCode = statusCode;
        res.headers = { 'content-type': contentType };
        res.destroy = () => req.destroy();
        callback(res);
        return res;
      };
      requests.push(req);
      return req;
    };

    const stop = watchLocalWork(() => 'http://127.0.0.1:3901', () => 'tok', (val) => seen.push(val), getRequest);
    assert.equal(requests[0].headers.authorization, 'Bearer tok');
    const okRes = requests[0].respond(200, 'application/octet-stream');
    okRes.emit('data', Buffer.from([1, 3]));
    okRes.emit('data', Buffer.from([3]));
    okRes.emit('data', Buffer.from([0]));
    assert.deepEqual(seen, [true, false]);

    requests[0].destroy();
    assert.deepEqual(seen, [true, false, null]);
    t.mock.timers.tick(1_000);
    assert.equal(requests.length, 2);
    requests[1].respond(403, 'text/plain');
    t.mock.timers.tick(29_999);
    assert.equal(requests.length, 2);
    t.mock.timers.tick(1);
    assert.equal(requests.length, 3);
    stop();
  });
});
