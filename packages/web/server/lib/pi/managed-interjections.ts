import type { TurnOrigin } from './prompt-display.js';
import { lineageOfManager } from './session-lineage.js';
import { cleanReportText } from './subsession-report.js';
import type { PiSessionEntry } from './session-lifecycle.js';

const MAX_CHARS = 500;
const MAX_COUNT = 5;

export const noteManagedUserInterjection = (
  entry: PiSessionEntry | undefined,
  text: string,
  turnOrigin?: TurnOrigin | undefined,
): void => {
  if (turnOrigin === 'agent') return;
  if (!entry || entry.disposed) return;
  const lineage = lineageOfManager(entry.session.sessionManager);
  if (lineage?.ownership !== 'managed') return;
  const trimmed = cleanReportText(text).slice(0, MAX_CHARS);
  if (trimmed.length === 0) return;
  entry.userInterjections.push(trimmed);
  if (entry.userInterjections.length > MAX_COUNT) {
    entry.userInterjections.splice(0, entry.userInterjections.length - MAX_COUNT);
  }
};
