export type TableDelimiter = ',' | ';' | '\t' | '|';

export const TABLE_DELIMITERS: readonly TableDelimiter[] = [',', ';', '\t', '|'];

const SAMPLE_LINE_COUNT = 20;

const countOutsideQuotes = (line: string, delimiter: TableDelimiter) => {
  let count = 0;
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && char === delimiter) count += 1;
  }
  return count;
};

const sampleLines = (content: string) => content
  .replace(/^\uFEFF/, '')
  .split(/\r?\n/)
  .filter((line) => line.trim().length > 0)
  .slice(0, SAMPLE_LINE_COUNT);

export const detectTableDelimiter = (content: string): TableDelimiter | null => {
  const lines = sampleLines(content);
  if (lines.length === 0) return null;

  let best: { delimiter: TableDelimiter; score: number } | null = null;
  for (const delimiter of TABLE_DELIMITERS) {
    const counts = lines.map((line) => countOutsideQuotes(line, delimiter));
    const withDelimiter = counts.filter((count) => count > 0);
    if (withDelimiter.length === 0) continue;
    if (lines.length > 2 && withDelimiter.length !== counts.length) continue;
    const minimum = Math.min(...withDelimiter);
    const spread = Math.max(...withDelimiter) - minimum;
    const score = minimum * 100 - spread * 10;
    if (best === null || score > best.score) {
      best = { delimiter, score };
    }
  }
  return best?.delimiter ?? null;
};
