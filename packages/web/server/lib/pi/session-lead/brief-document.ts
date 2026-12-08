export const BRIEF_MAX_CHARS = 12_000;
export const BRIEF_WARN_CHARS = 9_000;
export const STRAND_MAX_CHARS = 600;
export const STRANDS_MARKER = '<!-- pialo:strands -->';

const STRAND_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface LeadBriefEdit {
  find: string;
  replace: string;
}

export interface LeadBriefStrandUpdate {
  id: string;
  text?: string | undefined;
  close?: boolean | undefined;
}

export interface ParsedStrand {
  id: string;
  text: string;
}

export interface ParsedBrief {
  freePart: string;
  strands: ParsedStrand[];
}

export interface BriefUpdateInput {
  current: string;
  brief?: string | undefined;
  edits?: LeadBriefEdit[] | undefined;
  strands?: LeadBriefStrandUpdate[] | undefined;
}

export type BriefUpdateResult =
  | { ok: true; document: string; warn: boolean; strands: string[]; chars: number }
  | { ok: false; error: string };

const strandHeadingOf = (line: string): string | null => {
  const match = /^### (\S+)\s*$/.exec(line);
  if (match === null) return null;
  return STRAND_ID.test(match[1] ?? '') ? (match[1] ?? null) : null;
};

const renderStrand = (strand: ParsedStrand): string[] => [`### ${strand.id}`, strand.text];

export function parseBriefDocument(raw: string): ParsedBrief {
  const markerIndex = raw.indexOf(STRANDS_MARKER);
  if (markerIndex < 0) return { freePart: raw, strands: [] };
  const freeHead = raw.slice(0, markerIndex);
  const rest = raw.slice(markerIndex + STRANDS_MARKER.length);
  const lines = rest.split('\n');
  const strands: ParsedStrand[] = [];
  const orphan: string[] = [];
  let current: ParsedStrand | null = null;
  let currentBody: string[] = [];
  for (const line of lines) {
    const id = strandHeadingOf(line);
    if (id !== null) {
      if (current !== null) strands.push({ id: current.id, text: currentBody.join('\n').trim() });
      current = { id, text: '' };
      currentBody = [];
      continue;
    }
    const isOtherHeading = /^#{1,6}\s/.test(line);
    if (current === null || isOtherHeading) {
      if (current !== null) strands.push({ id: current.id, text: currentBody.join('\n').trim() });
      current = null;
      currentBody = [];
      orphan.push(line);
      continue;
    }
    currentBody.push(line);
  }
  if (current !== null) strands.push({ id: current.id, text: currentBody.join('\n').trim() });
  const freeTail = orphan.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
  const freePart = freeTail.length > 0 ? `${freeHead.replace(/\n+$/, '')}\n\n${freeTail}` : freeHead;
  return { freePart, strands };
}

const checkLimits = (document: string, strands: ParsedStrand[]): string | null => {
  for (const strand of strands) {
    if (strand.text.length > STRAND_MAX_CHARS) {
      return `Strand "${strand.id}" exceeds the ${STRAND_MAX_CHARS}-character limit (${strand.text.length}).`;
    }
    if (strand.text.split('\n').some((line) => /^#{1,6}\s/.test(line))) {
      return `Strand "${strand.id}" must not contain markdown headings.`;
    }
  }
  if (document.length > BRIEF_MAX_CHARS) {
    return `The brief exceeds the ${BRIEF_MAX_CHARS.toLocaleString('en-US')}-character limit (${document.length}).`;
  }
  return null;
};

export function applyBriefUpdate(input: BriefUpdateInput): BriefUpdateResult {
  const parsed = parseBriefDocument(input.current);
  const strandsTouched = input.strands !== undefined || input.brief !== undefined;
  let freePart = input.brief === undefined ? parsed.freePart : input.brief;
  let strands = parsed.strands.map((strand) => ({ ...strand }));

  for (const operation of input.strands ?? []) {
    if (!STRAND_ID.test(operation.id)) return { ok: false, error: `Invalid strand id "${operation.id}".` };
    if (operation.close === true) {
      const index = strands.findIndex((strand) => strand.id === operation.id);
      if (index < 0) return { ok: false, error: `Strand "${operation.id}" is not open.` };
      strands.splice(index, 1);
      continue;
    }
    const index = strands.findIndex((strand) => strand.id === operation.id);
    const text = operation.text ?? (index >= 0 ? (strands[index]?.text ?? '') : '');
    if (text.split('\n').some((line) => /^#{1,6}\s/.test(line))) {
      return { ok: false, error: `Strand "${operation.id}" must not contain markdown headings.` };
    }
    if (text.length > STRAND_MAX_CHARS) {
      return { ok: false, error: `Strand "${operation.id}" exceeds the ${STRAND_MAX_CHARS}-character limit (${text.length}).` };
    }
    if (index >= 0) strands[index] = { id: operation.id, text };
    else strands.push({ id: operation.id, text });
  }

  let document: string;
  if (!strandsTouched && (input.edits === undefined || input.edits.length === 0)) {
    document = input.current;
  } else {
    const strandPart = strands.length > 0
      ? [STRANDS_MARKER, ...strands.flatMap(renderStrand)].join('\n\n')
      : STRANDS_MARKER;
    document = `${freePart.replace(/\n+$/, '')}\n\n${strandPart}\n`;
    for (const edit of input.edits ?? []) {
      const occurrences = document.split(edit.find).length - 1;
      if (occurrences === 0) return { ok: false, error: `The text to replace was not found: "${edit.find.slice(0, 120)}".` };
      if (occurrences > 1) return { ok: false, error: `The text to replace appears ${occurrences} times, refuse to pick one: "${edit.find.slice(0, 120)}".` };
      document = document.replace(edit.find, () => edit.replace);
      const reparsed = parseBriefDocument(document);
      freePart = reparsed.freePart;
      strands = reparsed.strands.map((strand) => ({ ...strand }));
    }
  }

  const finalParsed = parseBriefDocument(document);
  const limitError = checkLimits(document, finalParsed.strands);
  if (limitError !== null) return { ok: false, error: limitError };
  return {
    ok: true,
    document,
    warn: document.length >= BRIEF_WARN_CHARS,
    strands: finalParsed.strands.map((strand) => strand.id),
    chars: document.length,
  };
}
