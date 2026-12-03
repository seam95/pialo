import type { AgentSession } from '@earendil-works/pi-coding-agent';

type UsageSource = { reasoning?: number } | undefined;

export function sumReportedReasoningTokens(
  session: Pick<AgentSession, 'sessionManager'>,
): number | undefined {
  let total = 0;
  let reported = false;
  const add = (usage: UsageSource): void => {
    if (usage?.reasoning === undefined) return;
    reported = true;
    total += usage.reasoning;
  };
  for (const entry of session.sessionManager.getEntries()) {
    if (entry.type === 'usage') {
      add(entry.usage);
    } else if ((entry.type === 'branch_summary' || entry.type === 'compaction') && entry.usage) {
      add(entry.usage);
    }
    if (entry.type !== 'message') continue;
    const message = entry.message;
    if (message.role === 'toolResult') add(message.usage);
    else if (message.role === 'assistant') add(message.usage);
  }
  return reported ? total : undefined;
}
