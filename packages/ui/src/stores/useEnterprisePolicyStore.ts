import { create } from 'zustand';
import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { getRuntimeKey } from '@/lib/runtime-switch';

const enterprisePolicySchema = z.object({
  enterpriseMode: z.boolean().default(false),
  remoteAccessRestricted: z.boolean().default(false),
  skipOnboarding: z.boolean().default(false),
});

export type EnterprisePolicyStatus = 'idle' | 'loading' | 'known' | 'error';

interface EnterprisePolicyState {
  status: EnterprisePolicyStatus;
  enterpriseMode: boolean;
  remoteAccessRestricted: boolean;
  skipOnboarding: boolean;
  loadedRuntimeKey: string | null;
  loadPolicy: () => Promise<void>;
  resetForRuntimeSwitch: () => void;
}

const DEFAULT_POLICY: Pick<
  EnterprisePolicyState,
  'status' | 'enterpriseMode' | 'remoteAccessRestricted' | 'skipOnboarding' | 'loadedRuntimeKey'
> = {
  status: 'idle',
  enterpriseMode: false,
  remoteAccessRestricted: false,
  skipOnboarding: false,
  loadedRuntimeKey: null,
};

let inflight: { runtimeKey: string; generation: number; promise: Promise<void> } | null = null;
let loadGeneration = 0;

export const useEnterprisePolicyStore = create<EnterprisePolicyState>()((set, get) => ({
  ...DEFAULT_POLICY,

  loadPolicy: async () => {
    const runtimeKey = getRuntimeKey();
    const state = get();
    if (state.status === 'known' && state.loadedRuntimeKey === runtimeKey) {
      return;
    }
    if (inflight && inflight.runtimeKey === runtimeKey) {
      return inflight.promise;
    }

    const generation = ++loadGeneration;
    set({ status: 'loading', loadedRuntimeKey: runtimeKey });

    const promise = (async () => {
      try {
        const response = await runtimeFetch('/api/pialo/enterprise-policy', {
          headers: { Accept: 'application/json' },
        });
        if (!response.ok) {
          throw new Error(`Policy request failed with ${response.status}`);
        }
        const parsed = enterprisePolicySchema.safeParse(await response.json());
        if (!parsed.success) {
          throw new Error('Invalid enterprise policy response');
        }
        if (generation !== loadGeneration || getRuntimeKey() !== runtimeKey) {
          return;
        }
        set({
          status: 'known',
          enterpriseMode: parsed.data.enterpriseMode,
          remoteAccessRestricted: parsed.data.remoteAccessRestricted,
          skipOnboarding: parsed.data.skipOnboarding,
          loadedRuntimeKey: runtimeKey,
        });
      } catch {
        if (generation !== loadGeneration || getRuntimeKey() !== runtimeKey) {
          return;
        }
        set({
          status: 'error',
          loadedRuntimeKey: runtimeKey,
        });
      } finally {
        if (inflight?.generation === generation) {
          inflight = null;
        }
      }
    })();

    inflight = { runtimeKey, generation, promise };
    return promise;
  },

  resetForRuntimeSwitch: () => {
    loadGeneration += 1;
    inflight = null;
    set({ ...DEFAULT_POLICY });
  },
}));
