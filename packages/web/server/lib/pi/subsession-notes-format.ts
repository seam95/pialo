export type SubsessionTurnEnding = 'finished' | 'failed' | 'stopped' | 'lost';
export type SubsessionTurnOrigin = 'user' | 'agent';

export const SUBSESSION_NOTE_EXCERPT_MAX = 400;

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

function cleanedExcerpt(raw: string): string {
  const stripped = [...raw]
    .filter((character) => !isDroppedControl(character.codePointAt(0) ?? 0))
    .join('');
  return stripped
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n\s*/g, ' ⏎ ')
    .trim()
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/"/g, "'");
}

export interface NoteExcerpt {
  excerpt: string;
  totalChars: number;
}

export function sanitizeNoteExcerpt(text: string): NoteExcerpt {
  const cleaned = cleanedExcerpt(text);
  const characters = [...cleaned];
  return {
    excerpt: characters.slice(0, SUBSESSION_NOTE_EXCERPT_MAX).join(''),
    totalChars: characters.length,
  };
}
