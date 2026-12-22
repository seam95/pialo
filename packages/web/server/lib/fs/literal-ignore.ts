import type { spawn as nodeSpawn } from 'node:child_process';

const PATTERN_CHARACTERS = /[*?[\\]/;
const LITERAL_ARGV_BUDGET = 16_384;

export const splitIgnoreCheckNames = (names: readonly string[]) => {
  const plain: string[] = [];
  const literal: string[] = [];
  for (const name of names) {
    if (!name) continue;
    if (PATTERN_CHARACTERS.test(name)) literal.push(name);
    else plain.push(name);
  }
  return { plain, literal };
};

export const literalIgnoreBatches = function* (names: readonly string[]) {
  let batch: string[] = [];
  let bytes = 0;
  for (const name of names) {
    const spec = `:(literal)${name}`;
    const cost = Buffer.byteLength(spec) + 1;
    if (bytes + cost > LITERAL_ARGV_BUDGET && batch.length > 0) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(spec);
    bytes += cost;
  }
  if (batch.length > 0) yield batch;
};

export const listLiteralIgnoredNames = async ({
  spawn,
  gitBinary,
  directory,
  names,
  timeoutMs,
  signal,
}: {
  spawn: typeof nodeSpawn;
  gitBinary: string;
  directory: string;
  names: readonly string[];
  timeoutMs: number;
  signal?: AbortSignal | undefined;
}): Promise<string[]> => {
  if (names.length === 0 || signal?.aborted) return [];
  const ignored = new Set<string>();
  for (const specs of literalIgnoreBatches(names)) {
    if (signal?.aborted) break;
    const stdout = await new Promise<string>((resolve) => {
      const child = spawn(
        gitBinary,
        ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory', '--', ...specs],
        { cwd: directory, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      let output = '';
      let settled = false;
      let timeout: ReturnType<typeof setTimeout> | null = null;
      const finish = (value: string) => {
        if (settled) return;
        settled = true;
        if (timeout) clearTimeout(timeout);
        signal?.removeEventListener('abort', stop);
        resolve(value);
      };
      const stop = () => {
        try { child.kill('SIGKILL'); } catch { void 0; }
        finish('');
      };
      if (timeoutMs > 0) timeout = setTimeout(stop, timeoutMs);
      signal?.addEventListener('abort', stop, { once: true });
      child.stdout?.setEncoding?.('utf8');
      child.stdout?.on('data', (chunk: string) => { output += chunk.toString(); });
      child.on('close', () => finish(output));
      child.on('error', () => finish(''));
    });
    for (const entry of stdout.split('\0')) {
      if (entry) ignored.add(entry.replace(/\/$/, ''));
    }
  }
  return [...ignored];
};
