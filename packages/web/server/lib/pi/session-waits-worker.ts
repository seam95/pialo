import { parentPort } from 'node:worker_threads';
import vm from 'node:vm';

import type { WireJson } from '@pialo/contracts';

export const WAIT_WORKER_BRIDGE_MAX_CALLS = 20;

type BridgeValue = string | number | null | { branch: string | null; head: string | null; dirty: boolean };
type BridgeArg = string | Record<string, import('@pialo/contracts').WireJson> | undefined;

interface RunMessage {
  type: 'run';
  code: string;
  state: WireJson | null;
  nowMs: number;
}

interface BridgeResultMessage {
  type: 'bridge-result';
  id: number;
  ok: boolean;
  value?: BridgeValue;
  message?: string;
}

type WorkerInbound = RunMessage | BridgeResultMessage;

interface WaitWorkerTools {
  sessionInfo: (target: string, options?: BridgeArg) => Promise<BridgeValue>;
  sessionList: (options?: BridgeArg) => Promise<BridgeValue>;
  sessionRead: (target: string, options?: BridgeArg) => Promise<BridgeValue>;
  gitStatus: () => Promise<BridgeValue>;
  now: () => number;
}

const port = parentPort;
if (!port) throw new Error('session-waits-worker must run inside a worker thread');

const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
const pendingBridges = new Map<number, { resolve: (value: BridgeValue) => void; reject: (error: Error) => void }>();
let bridgeCallsLeft = WAIT_WORKER_BRIDGE_MAX_CALLS;

const callBridge = (name: string, args: BridgeArg[]): Promise<BridgeValue> => {
  if (bridgeCallsLeft <= 0) {
    return Promise.reject(new Error(`blocked: more than ${WAIT_WORKER_BRIDGE_MAX_CALLS} bridge calls in one wait check`));
  }
  bridgeCallsLeft -= 1;
  const id = (pendingBridges.size > 0 ? Math.max(...pendingBridges.keys()) : 0) + 1;
  return new Promise((resolve, reject) => {
    pendingBridges.set(id, { resolve, reject });
    port.postMessage({ type: 'bridge-call', id, name, args });
  });
};

const tools: WaitWorkerTools = {
  sessionInfo: (target, options) => callBridge('sessionInfo', [target, options]),
  sessionList: (options) => callBridge('sessionList', [options]),
  sessionRead: (target, options) => callBridge('sessionRead', [target, options]),
  gitStatus: () => callBridge('gitStatus', []),
  now: () => nowMs,
};
let nowMs = 0;

const runOnce = async (message: RunMessage): Promise<void> => {
  bridgeCallsLeft = WAIT_WORKER_BRIDGE_MAX_CALLS;
  nowMs = message.nowMs;
  const stateIn: WireJson = message.state ?? {};
  try {
    // SAFETY: the wrapper compiles to a single async function expression, so runInContext always yields one.
    const run = new vm.Script(`(async (state, tools) => {\n${message.code}\n})`).runInContext(context) as (
      state: WireJson,
      tools: WaitWorkerTools,
    ) => Promise<WireJson | null>;
    const value = await run(stateIn, tools);
    port.postMessage({
      type: 'result',
      ok: true,
      value: JSON.parse(JSON.stringify(value ?? null)),
      state: JSON.parse(JSON.stringify(stateIn)),
    });
  } catch (error) {
    port.postMessage({
      type: 'result',
      ok: false,
      message: error instanceof Error ? error.message : 'The wait script failed inside the sandbox.',
    });
  }
};

port.on('message', (raw: WorkerInbound) => {
  if (raw.type === 'run') {
    void runOnce(raw);
    return;
  }
  if (raw.type === 'bridge-result') {
    const pending = pendingBridges.get(raw.id);
    if (!pending) return;
    pendingBridges.delete(raw.id);
    if (raw.ok) pending.resolve(raw.value ?? null);
    else pending.reject(new Error(raw.message ?? 'The bridge call failed.'));
  }
});
