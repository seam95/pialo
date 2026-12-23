import trash from 'trash';

export type TrashImplementation = (target: string) => Promise<void>;

export interface TrashRuntime {
  trash: (target: string) => Promise<void>;
}

export const defaultTrashFile: TrashImplementation = async (target) => {
  await trash(target, { glob: false });
};

export function createTrashRuntime(
  injected: ((target: string) => Promise<void>) | undefined,
): TrashRuntime {
  const implementation = injected
    ? async (target: string) => {
        await injected(target);
      }
    : defaultTrashFile;
  return {
    trash: async (target: string) => {
      await implementation(target);
    },
  };
}
