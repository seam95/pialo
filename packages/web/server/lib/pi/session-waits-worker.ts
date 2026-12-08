import { parentPort } from 'node:worker_threads';
import vm from 'node:vm';

import type { WireJson } from '@pialo/contracts';

export const WAIT_WORKER_BRIDGE_MAX_CALLS = 20;
export const WAIT_WORKER_MAX_OLD_SPACE_MB = 256;

type BridgeValue = string | { branch: string | null; head: string | null; dirty: boolean };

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

const port = parentPort;
if (!port) throw new Error('session-waits-worker must run inside a worker thread');

const pendingBridges = new Map<number, { resolve: (value: string) => void; reject: (error: Error) => void }>();
let bridgeCallsLeft = WAIT_WORKER_BRIDGE_MAX_CALLS;

const callBridgeJson = (name: string, argsJson: string): Promise<string> => {
  if (bridgeCallsLeft <= 0) {
    return Promise.reject(new Error(`blocked: more than ${WAIT_WORKER_BRIDGE_MAX_CALLS} bridge calls in one wait check`));
  }
  bridgeCallsLeft -= 1;
  const id = (pendingBridges.size > 0 ? Math.max(...pendingBridges.keys()) : 0) + 1;
  return new Promise((resolve, reject) => {
    pendingBridges.set(id, { resolve, reject });
    port.postMessage({ type: 'bridge-call', id, name, argsJson });
  });
};

const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
// SAFETY: the sandbox context is the plain object created above, so its Promise is that realm's constructor.
const VMPromise = vm.runInContext('Promise', context) as PromiseConstructor;

const rejectDynamicImport = (): never => {
  throw new Error('blocked: the wait sandbox does not load modules.');
};

type SandboxBridgeResult = Promise<string>;
type SandboxBridgeCall = (name: string, argsJson: string) => SandboxBridgeResult;
type SandboxExecutor = (settle: (value: string) => void, fail: (error: Error) => void) => void;

const settleBridge = (work: SandboxExecutor): SandboxBridgeResult => {
  const settled = new VMPromise(work);
  // SAFETY: the executor's own settle/fail pair carries exactly the string and error types SandboxBridgeResult declares.
  return settled as SandboxBridgeResult;
};

const nativeBridge = Object.setPrototypeOf((name: string, argsJson: string): SandboxBridgeResult => {
  if (name.length === 0) {
    return settleBridge((_settle, fail) => fail(new Error('blocked: bridge calls take a name.')));
  }
  let args: unknown;
  try {
    args = JSON.parse(argsJson);
  } catch {
    return settleBridge((_settle, fail) => fail(new Error('blocked: bridge arguments must be JSON.')));
  }
  return settleBridge((settle, fail) => {
    void callBridgeJson(name, JSON.stringify(args ?? [])).then(settle, fail);
  });
}, null);

const WRAPPER_PREFIX = `(async (nativeBridge) => {
  let state = JSON.parse(__STATE_JSON__);
  const readBridge = async (name, args) => JSON.parse(await nativeBridge(name, JSON.stringify(args)));
  const runStartMs = __NOW_MS__;
  const tools = {
    sessionInfo: (target, options) => readBridge('sessionInfo', [String(target), options ?? null]),
    sessionList: (options) => readBridge('sessionList', [options ?? null]),
    sessionRead: (target, options) => readBridge('sessionRead', [String(target), options ?? null]),
    gitStatus: () => readBridge('gitStatus', []),
    now: () => runStartMs,
  };
  const run = async () => {
`;

const WRAPPER_SUFFIX = `
  };
  const value = await run();
  return JSON.stringify({ value: value === undefined ? null : value, state });
})`;

const runOnce = async (message: RunMessage): Promise<void> => {
  bridgeCallsLeft = WAIT_WORKER_BRIDGE_MAX_CALLS;
  try {
    const stateJson = JSON.stringify(message.state ?? null);
    const nowJson = JSON.stringify(String(message.nowMs));
    const source = `${WRAPPER_PREFIX}\n${message.code}\n${WRAPPER_SUFFIX}`
      .replace('__STATE_JSON__', () => JSON.stringify(stateJson))
      .replace('__NOW_MS__', () => nowJson);
    // SAFETY: the wrapper compiles to a single async function expression taking the bridge above, so runInContext yields exactly that.
    const run = new vm.Script(source, { importModuleDynamically: rejectDynamicImport }).runInContext(context) as (
      nativeBridge: SandboxBridgeCall,
    ) => Promise<string>;
    const payloadJson = await run(nativeBridge);
    // SAFETY: the wrapper stringifies exactly the { value, state } pair this reads back.
    const payload = JSON.parse(payloadJson) as { value?: unknown; state?: unknown };
    port.postMessage({
      type: 'result',
      ok: true,
      value: JSON.parse(JSON.stringify(payload.value ?? null)),
      state: JSON.parse(JSON.stringify(payload.state ?? null)),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    port.postMessage({
      type: 'result',
      ok: false,
      message: message.length > 0 ? message : 'The wait script failed inside the sandbox.',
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
    if (raw.ok) pending.resolve(JSON.stringify(raw.value ?? null));
    else pending.reject(new Error(raw.message ?? 'The bridge call failed.'));
  }
});
