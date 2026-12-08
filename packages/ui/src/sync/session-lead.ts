import type { PiClient } from '@/lib/pi/client';
import type { PiSendMessageParams } from '@/lib/pi/client-send';

export const sendLeadReply = async (client: PiClient, sessionId: string, directory: string | null, question: string, option: string): Promise<void> => {
  const text = `Answer to "${question}": ${option}`;
  const params: PiSendMessageParams = { id: sessionId, providerID: '', text };
  if (directory !== null) params.directory = directory;
  await client.sendMessage(params);
};
