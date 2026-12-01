import { StringDecoder } from 'node:string_decoder';

export const EXEC_JOB_MAX_OUTPUT_BYTES = 1024 * 1024;

const cutAtUtf8Boundary = (buffer: Buffer, length: number) => {
  const end = Math.min(length, buffer.length);
  let start = end - 1;
  while (start >= 0 && ((buffer[start] ?? 0) & 0xc0) === 0x80) {
    start -= 1;
  }
  if (start < 0) return 0;
  const lead = buffer[start];
  if (lead === undefined) return 0;
  const width = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  return start + width <= end ? end : start;
};

export interface BoundedOutputSnapshot {
  stdout: string;
  stderr: string;
  outputTruncated: boolean;
}

export const createBoundedOutputCollector = ({ maxBytes = EXEC_JOB_MAX_OUTPUT_BYTES }: {
  maxBytes?: number;
} = {}) => {
  const streams = {
    stdout: { decoder: new StringDecoder('utf8'), text: '' },
    stderr: { decoder: new StringDecoder('utf8'), text: '' },
  };
  let remaining = Math.max(0, maxBytes);
  let outputTruncated = false;

  const append = (name: 'stdout' | 'stderr', chunk: Buffer | string) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (remaining <= 0) {
      if (buffer.length > 0) outputTruncated = true;
      return;
    }
    const accepted = Math.min(buffer.length, remaining);
    remaining -= accepted;
    const complete = accepted < buffer.length;
    if (complete) outputTruncated = true;
    const slice = complete ? buffer.subarray(0, cutAtUtf8Boundary(buffer, accepted)) : buffer;
    streams[name].text += streams[name].decoder.write(slice);
  };

  return {
    appendStdout: (chunk: Buffer | string) => append('stdout', chunk),
    appendStderr: (chunk: Buffer | string) => append('stderr', chunk),
    snapshot: (): BoundedOutputSnapshot => ({
      stdout: streams.stdout.text,
      stderr: streams.stderr.text,
      outputTruncated,
    }),
  };
};
