import type { SubsessionProposal, SubsessionQueuedNotesSnapshot, WsChannel, WsPushData } from '@pialo/contracts';
import { WS_CHANNELS } from '@pialo/contracts';

import type { SubsessionsRuntime } from './subsessions-host.js';

export const subsessionPublishDependencies = (
  push: (channel: WsChannel, data: WsPushData) => void,
) => ({
  publishProposals: (parentSessionId: string, proposals: SubsessionProposal[]) => {
    push(WS_CHANNELS.subsessionProposalsChanged, { parentSessionId, proposals });
  },
  publishQueuedNotes: (snapshot: SubsessionQueuedNotesSnapshot) => {
    push(WS_CHANNELS.subsessionQueuedNotesChanged, snapshot);
  },
});

export const subsessionRouteDependencies = (
  subsessions: Pick<SubsessionsRuntime, 'listProposals' | 'listQueuedNotes' | 'resumeWake'>,
) => ({
  listProposals: (parentSessionId: string) => subsessions.listProposals(parentSessionId),
  listQueuedNotes: (parentSessionId: string) => subsessions.listQueuedNotes(parentSessionId),
  resumeWake: (parentSessionId: string) => subsessions.resumeWake(parentSessionId),
});
