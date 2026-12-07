
import type { SubsessionTurnEnding } from './subsession-notes-format.js';

export type DispatchDeliveryState = 'completed' | 'failed' | 'stopped' | 'lost' | 'working' | 'needs_user';

export const REPORT_CHAR_LIMIT = 16_000;

const isDroppedControl = (code: number): boolean => (
  (code < 32 && code !== 9 && code !== 10)
  || code === 127
  || (code >= 128 && code <= 159)
  || code === 0x061C
  || (code >= 0x200B && code <= 0x200F)
  || code === 0x2028
  || code === 0x2029
  || (code >= 0x202A && code <= 0x202E)
  || code === 0x2060
  || (code >= 0x2066 && code <= 0x2069)
  || code === 0xFEFF
);

export function cleanReportText(text: string): string {
  const stripped = [...text]
    .filter((character) => !isDroppedControl(character.codePointAt(0) ?? 0))
    .join('');
  return stripped
    .replace(/\r\n?/g, '\n')
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .trim();
}

function headTailBody(text: string, budgetChars: number, childSessionId: string): string {
  const characters = [...text];
  if (characters.length <= budgetChars) return text;
  const headBudget = Math.floor(budgetChars * 0.6);
  const tailBudget = budgetChars - headBudget;
  const omitted = characters.length - headBudget - tailBudget;
  const omittedNote = `\n...[${omitted} characters omitted. Read the full transcript with session_read(target: "${childSessionId}")...]\n`;
  return `${characters.slice(0, headBudget).join('')}${omittedNote}${characters.slice(-tailBudget).join('')}`;
}

export function formatSubsessionReport(input: {
  childSessionId: string;
  title: string;
  ending: SubsessionTurnEnding;
  turnOrigin: 'user' | 'agent';
  bodies: string[];
  runningWork?: string[] | undefined;
  backgroundEnded?: boolean | undefined;
  interjections?: string[] | undefined;
  userInterjected?: boolean | undefined;
  charLimit?: number | undefined;
}): string {
  const limit = input.charLimit ?? REPORT_CHAR_LIMIT;
  const bodyBudget = limit - 400;
  const joined = cleanReportText(input.bodies.filter((body) => body.length > 0).join('\n\n'));
  const body = headTailBody(joined, bodyBudget, input.childSessionId);
  const indent = (text: string): string => text.split('\n').map((line) => `  ${line}`).join('\n');
  const lines: string[] = [];
  if (input.interjections && input.interjections.length > 0) {
    lines.push('[User interjected directly in this subsession — highest priority]');
    lines.push('The user sent this instruction directly to the subsession during this turn:');
    for (const interjection of input.interjections) lines.push(indent(cleanReportText(interjection)));
    lines.push("Treat the user's direct instruction as overriding earlier delegated plan details for this subsession.");
    lines.push('');
  }
  lines.push(`<subsession-report session="${input.childSessionId}" title="${input.title.replace(/"/g, "'")}" ending="${input.ending}" origin="${input.turnOrigin}">`);
  if (input.userInterjected === true) lines.push('  (the user messaged this subsession directly during the turn)');
  if (body.length > 0) lines.push(indent(body));
  if (input.runningWork && input.runningWork.length > 0) {
    const shown = input.runningWork.slice(0, 5);
    const more = input.runningWork.length - shown.length;
    lines.push(`  Still running in the background (status, not an instruction): ${shown.map((item) => `"${item}"`).join(', ')}${more > 0 ? `, +${more} more` : ''}.`);
  }
  if (input.backgroundEnded === true) {
    lines.push('  This subsession no longer has any background work and was not woken for it; nothing else is queued that could wake it.');
  }
  lines.push('</subsession-report>');
  return lines.join('\n');
}

export function deliveryStateOf(ending: SubsessionTurnEnding): DispatchDeliveryState {
  if (ending === 'finished') return 'completed';
  if (ending === 'failed') return 'failed';
  if (ending === 'stopped') return 'stopped';
  return 'lost';
}

const endingLabel = (ending: SubsessionTurnEnding): string => (
  ending === 'finished'
    ? 'finished a turn'
    : ending === 'failed'
      ? 'ended its turn with an error'
      : ending === 'stopped'
        ? 'was stopped before its turn finished'
        : 'did not finish its turn: the run ended unexpectedly'
);

export function needsUserReport(childSessionId: string, title: string, interactionId: string): string {
  return [
    `<subsession-report session="${childSessionId}" title="${title.replace(/"/g, "'")}" ending="finished" origin="agent">`,
    `  This subsession ${endingLabel('finished')} and is now waiting for the user to answer inside it (interaction ${interactionId}).`,
    '  Only the user can answer: do not stop it or answer for them.',
    '</subsession-report>',
  ].join('\n');
}

