import type { LeadBriefContent } from '@pialo/contracts';

import { WS_METHODS } from '@pialo/contracts';

import type { PiClient } from '@/lib/pi/client';
import type { PiSendMessageParams } from '@/lib/pi/client-send';

export const sendLeadReply = async (client: PiClient, sessionId: string, directory: string | null, question: string, option: string): Promise<void> => {
  const text = `Answer to "${question}": ${option}`;
  const params: PiSendMessageParams = { id: sessionId, providerID: '', text };
  if (directory !== null) params.directory = directory;
  await client.sendMessage(params);
};

export const dismissLeadSuggestion = async (client: PiClient, sessionId: string, suggestion: string): Promise<void> => {
  await client.connection().request(WS_METHODS.leadDismissSuggestion, { sessionId, suggestion });
};

export const readLeadBriefText = async (client: PiClient, sessionId: string): Promise<LeadBriefContent> => {
  return await client.connection().request(WS_METHODS.leadReadBrief, { sessionId });
};

export const setLeadEnabled = async (client: PiClient, sessionId: string, directory: string, enabled: boolean): Promise<{ active: boolean }> => {
  return await client.connection().request(WS_METHODS.leadSetEnabled, { sessionId, directory, enabled });
};

export const handOverToLead = async (client: PiClient, sessionId: string, directory: string, leadSessionId: string): Promise<void> => {
  await client.connection().request(WS_METHODS.leadHandOverSession, { sessionId, directory, leadSessionId });
};

