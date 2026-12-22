import { requestSshLfsLogin, withLfsLogin } from './lfs-ssh-authentication.js';
import type {
  AuxiliaryAuthority, ExecutionControls, HydrationPlan, LeasedTransportContext,
  RunOptions, RunResult, TransportContext, TransportPlan,
} from './network-execution-contracts.js';

export type AuxiliaryPlan = TransportPlan & { rawEndpoint: string; auxiliaryKind: 'submodule' | 'lfs' };

interface AuxiliaryTransfer {
  authority: AuxiliaryAuthority;
  auxiliaryPlan: AuxiliaryPlan;
  context: LeasedTransportContext;
}

interface AuxiliaryTransferDependencies {
  currentAuxiliaryAuthority: (
    plan: HydrationPlan,
    kind: 'submodule' | 'lfs',
    rawEndpoint: string,
    controls: ExecutionControls | undefined,
    deadline: number,
  ) => Promise<AuxiliaryAuthority>;
  auxiliaryTransport: (
    plan: HydrationPlan,
    kind: 'submodule' | 'lfs',
    rawEndpoint: string,
    controls: ExecutionControls,
    deadline: number,
  ) => Promise<AuxiliaryTransfer>;
  commandResult: (
    plan: AuxiliaryPlan,
    controls: ExecutionControls,
    args: string[],
    context: TransportContext,
    deadline: number,
    options: { transfer: true },
  ) => Promise<RunResult>;
  run: (options: RunOptions & { rawOutput?: false }) => Promise<RunResult>;
  safeRevoke: (context: LeasedTransportContext | undefined) => Promise<boolean>;
}

export const createAuxiliaryTransfers = ({
  currentAuxiliaryAuthority,
  auxiliaryTransport,
  commandResult,
  run,
  safeRevoke,
}: AuxiliaryTransferDependencies) => {
  const fetchLfsObjects = async ({
    transfer,
    hydrationPlan,
    controls,
    remoteName,
    sshRemote,
    context,
    deadline,
  }: {
    transfer: AuxiliaryTransfer;
    hydrationPlan: HydrationPlan;
    controls: ExecutionControls;
    remoteName: string;
    sshRemote: string | undefined;
    context: TransportContext;
    deadline: number;
  }): Promise<void> => {
    const derivedEndpoint = transfer.auxiliaryPlan.rawEndpoint;
    const fetchArgs = (endpoint: string) => ['-c', `lfs.url=${endpoint}`, 'lfs', 'fetch', remoteName, 'HEAD'];
    const login = sshRemote
      ? await requestSshLfsLogin(
        context,
        sshRemote,
        derivedEndpoint,
        (args, env) => run({ cwd: transfer.auxiliaryPlan.directory, args, env, controls, deadline }),
      )
      : null;

    if (login && login.endpoint !== derivedEndpoint) {
      let authorized = false;
      try {
        await currentAuxiliaryAuthority(hydrationPlan, 'lfs', login.endpoint, controls, deadline);
        authorized = true;
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'GIT_AUXILIARY_AUTHORIZATION_REQUIRED')) throw error;
      }
      if (authorized) {
        const alternate = await auxiliaryTransport(hydrationPlan, 'lfs', login.endpoint, controls, deadline);
        let cleanupFailed = false;
        let commandError: Error | undefined;
        try {
          const alternateContext = withLfsLogin(
            { ...alternate.context, env: { ...alternate.context.env, GIT_LFS_SKIP_SMUDGE: '1' } },
            login,
          );
          await commandResult(alternate.auxiliaryPlan, controls, fetchArgs(login.endpoint), alternateContext, deadline, { transfer: true });
        } catch (error) {
          commandError = error instanceof Error ? error : new Error(String(error));
        } finally {
          cleanupFailed = await safeRevoke(alternate.context);
        }
        if (commandError) throw commandError;
        if (cleanupFailed) {
          throw Object.assign(new Error('Git LFS credential cleanup failed'), { code: 'UNKNOWN', status: 500 });
        }
        return;
      }
    }

    const ready = login?.endpoint === derivedEndpoint ? withLfsLogin(context, login) : context;
    await commandResult(transfer.auxiliaryPlan, controls, fetchArgs(derivedEndpoint), ready, deadline, { transfer: true });
  };

  return { fetchLfsObjects };
};
