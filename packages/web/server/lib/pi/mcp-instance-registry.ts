import type { McpServerStatusUpdate } from './mcp-config.js';
import type { LazyStdioLifecycleEvent } from './mcp-lazy-stdio-transport.js';

export interface McpInstanceRegistryDependencies {
  normalizeDirectory: (directory: string) => string;
  knownToolsOf: (directory: string, name: string) => readonly string[];
  applyStatus: (directory: string, name: string, update: McpServerStatusUpdate) => void;
}

export interface McpInstanceTracker {
  report: (event: LazyStdioLifecycleEvent) => void;
}

export interface McpInstanceRegistry {
  track: (directory: string, name: string) => McpInstanceTracker;
  publish: (directory: string, name: string, tools?: readonly string[]) => void;
  publishConnected: (directory: string, name: string, tools: readonly string[]) => void;
  retireServer: (name: string) => void;
  retireDirectory: (directory: string | null | undefined) => void;
}

interface TrackedInstance {
  directory: string;
  name: string;
  generation: number;
  phase: LazyStdioLifecycleEvent['phase'];
  tools: readonly string[];
  reported: boolean;
}

export function createMcpInstanceRegistry(dependencies: McpInstanceRegistryDependencies): McpInstanceRegistry {
  const instances = new Map<string, Map<object, TrackedInstance>>();
  const generations = new Map<string, number>();
  const failures = new Map<string, string>();
  const instanceKey = (directory: string, name: string): string => `${dependencies.normalizeDirectory(directory)}\n${name}`;

  const liveOf = (key: string): TrackedInstance[] => [...(instances.get(key)?.values() ?? [])].filter((instance) => instance.reported && instance.phase !== 'closed');

  const derive = (key: string, directory: string, name: string, tools: readonly string[], assumeConnected: boolean): void => {
    const live = liveOf(key);
    if (live.some((instance) => instance.phase === 'awake')) {
      dependencies.applyStatus(directory, name, { state: 'connected', tools });
      return;
    }
    if (live.some((instance) => instance.phase === 'waking')) {
      dependencies.applyStatus(directory, name, { state: 'connecting', tools });
      return;
    }
    const sleeping = live.filter((instance) => instance.phase === 'sleeping');
    if (sleeping.length > 0 || assumeConnected) {
      const update: McpServerStatusUpdate = { state: sleeping.length > 0 ? 'idle' : 'connected', tools };
      const error = failures.get(key);
      if (sleeping.length > 0 && error !== undefined) update.detail = error;
      dependencies.applyStatus(directory, name, update);
      return;
    }
    const failure = failures.get(key);
    const update: McpServerStatusUpdate = failure === undefined ? { state: 'idle', tools } : { state: 'failed', tools, detail: failure };
    dependencies.applyStatus(directory, name, update);
  };

  const publish = (directory: string, name: string, tools: readonly string[], assumeConnected: boolean): void => {
    const key = instanceKey(directory, name);
    const live = liveOf(key);
    const listed = live.find((instance) => instance.tools.length > 0)?.tools ?? (tools.length > 0 ? tools : dependencies.knownToolsOf(directory, name));
    derive(key, directory, name, listed, assumeConnected);
  };

  const retire = (key: string): void => {
    const generation = generations.get(key) ?? 0;
    generations.set(key, generation + 1);
    failures.delete(key);
    const set = instances.get(key);
    if (!set) return;
    const retired = [...set.entries()].filter(([, instance]) => instance.generation === generation);
    for (const [token] of retired) set.delete(token);
    const first = retired[0]?.[1];
    if (first) publish(first.directory, first.name, [], false);
  };

  return {
    track: (directory, name) => {
      const key = instanceKey(directory, name);
      const instance: TrackedInstance = { directory, name, generation: generations.get(key) ?? 0, phase: 'sleeping', tools: [], reported: false };
      const token = {};
      const set = instances.get(key) ?? new Map<object, TrackedInstance>();
      set.set(token, instance);
      instances.set(key, set);
      return {
        report: (event) => {
          if (set.get(token) !== instance || instance.generation !== (generations.get(key) ?? 0)) return;
          instance.reported = true;
          instance.phase = event.phase;
          if (event.phase === 'sleeping' || event.phase === 'awake') instance.tools = event.tools;
          if (event.phase === 'failed') failures.set(key, event.error);
          if (event.phase === 'awake') failures.delete(key);
          if (event.phase === 'closed') set.delete(token);
          publish(directory, name, instance.tools, false);
        },
      };
    },
    publish: (directory, name, tools = []) => publish(directory, name, tools, false),
    publishConnected: (directory, name, tools) => publish(directory, name, tools, true),
    retireServer: (name) => {
      for (const key of [...instances.keys()]) {
        if (key.endsWith(`\n${name}`)) retire(key);
      }
    },
    retireDirectory: (directory) => {
      if (directory === undefined || directory === null) {
        for (const key of [...instances.keys()]) retire(key);
        return;
      }
      for (const key of [...instances.keys()]) {
        if (key.startsWith(`${dependencies.normalizeDirectory(directory)}\n`)) retire(key);
      }
    },
  };
}
