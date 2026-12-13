import fs from 'node:fs';
import path from 'node:path';

import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import { z } from 'zod';

import type { SessionLineage, WireJson } from '@pialo/contracts';

import { isRecord, isString } from '../shared/object-guards.js';
import { parseSessionLineageRecordLine, SESSION_LINEAGE_ENTRY_TYPE } from './session-lineage.js';

export interface ScannedSession {
  path: string;
  id: string;
  cwd: string;
  name: string | undefined;
  firstPrompt: string | undefined;
  lineage: SessionLineage | undefined;
  mtimeMs: number;
}

interface ScanCacheEntry {
  mtimeMs: number;
  size: number;
  value: ScannedSession | null;
}

const SESSION_SCAN_CACHE_LIMIT = 5000;
const SESSION_TAIL_BYTES = 128 * 1024;
const SMALL_SCAN_FILE_BYTES = 2 * 1024 * 1024;
const LARGE_SCAN_CHUNK_BYTES = 512 * 1024;
const MAX_SKIPPABLE_LINE_BYTES = 64 * 1024;
const DISCOVER_CONCURRENCY = 16;
const INFO_MARKER = Buffer.from('"session_info"');
const LINEAGE_MARKER = Buffer.from(SESSION_LINEAGE_ENTRY_TYPE);
const MESSAGE_MARKER = Buffer.from('"message"');
const USER_MARKER = Buffer.from('"user"');
const scanCache = new Map<string, ScanCacheEntry>();

function sessionsRoot(): string {
  return path.join(getAgentDir(), 'sessions');
}

function messageText(message: AgentMessage): string {
  if (message.role === 'user' || message.role === 'assistant' || message.role === 'toolResult' || message.role === 'custom') {
    const content = message.content;
    if (isString(content)) return content;
    if (!Array.isArray(content)) return '';
    return content
      .flatMap((block) => (isRecord(block) && block.type === 'text' && isString(block.text) ? [block.text] : []))
      .join('\n');
  }
  return '';
}

function latestSessionName(filePath: string, size: number): string | undefined {
  const length = Math.min(size, SESSION_TAIL_BYTES);
  if (length <= 0) return undefined;
  const buffer = Buffer.alloc(length);
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, length, size - length);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const lines = buffer.toString('utf8').split('\n');
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]?.trim();
    if (!line) continue;
    let entry: WireJson;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(entry) || entry.type !== 'session_info') continue;
    const name = isString(entry.name) ? entry.name.trim() : '';
    return name.length > 0 ? name : undefined;
  }
  return undefined;
}

interface ScanAccumulator {
  id: string | undefined;
  cwd: string;
  firstPrompt: string | undefined;
  name: string | undefined;
  lineage: SessionLineage | undefined;
}

function consumeScannedLine(line: string, state: ScanAccumulator): boolean {
  let entry: WireJson;
  try {
    entry = JSON.parse(line);
  } catch {
    return true;
  }
  if (!isRecord(entry)) return true;
  if (state.id === undefined) {
    if (entry.type !== 'session' || !isString(entry.id)) return false;
    state.id = entry.id;
    state.cwd = isString(entry.cwd) ? entry.cwd : '';
    return true;
  }
  if (entry.type === 'session_info') {
    const candidate = isString(entry.name) ? entry.name.trim() : '';
    state.name = candidate.length > 0 ? candidate : undefined;
    return true;
  }
  if (entry.type === 'custom' && entry.customType === SESSION_LINEAGE_ENTRY_TYPE) {
    const record = parseSessionLineageRecordLine(line);
    if (record?.kind === 'detached') state.lineage = undefined;
    else if (record?.kind === 'subsession') state.lineage = record.lineage;
    return true;
  }
  if (entry.type !== 'message' || !isRecord(entry.message)) return true;
  if (entry.message.role !== 'user') return true;
  const parsedMessage = z.custom<AgentMessage>().safeParse(entry.message);
  const text = parsedMessage.success ? messageText(parsedMessage.data) : '';
  if (text.trim().length > 0) {
    state.firstPrompt ??= text;
  }
  return true;
}

function lineBoundsAt(buffer: Buffer, offset: number) {
  let start = offset;
  while (start > 0 && buffer[start - 1] !== 0x0a) start -= 1;
  const nl = buffer.indexOf(0x0a, offset);
  return { start, end: nl === -1 ? buffer.length : nl };
}

function scanBufferInto(buffer: Buffer, state: ScanAccumulator): boolean {
  let pos = 0;
  while (pos < buffer.length) {
    const nl = buffer.indexOf(0x0a, pos);
    const end = nl === -1 ? buffer.length : nl;
    const raw = buffer.subarray(pos, end).toString('utf8').trim();
    pos = end + 1;
    if (!raw) continue;
    if (!consumeScannedLine(raw, state)) return false;
    if (state.id !== undefined) break;
  }
  if (state.id === undefined) return false;

  let scanPos = pos;
  while (scanPos < buffer.length && state.firstPrompt === undefined) {
    const nl = buffer.indexOf(0x0a, scanPos);
    const end = nl === -1 ? buffer.length : nl;
    const slice = buffer.subarray(scanPos, end);
    scanPos = end + 1;
    if (slice.length === 0) continue;
    const hasUserMessage = slice.indexOf(MESSAGE_MARKER) !== -1 && slice.indexOf(USER_MARKER) !== -1;
    if (hasUserMessage) {
      consumeScannedLine(slice.toString('utf8').trim(), state);
    }
  }

  const matchedStarts: number[] = [];
  for (const marker of [INFO_MARKER, LINEAGE_MARKER]) {
    let idx = buffer.indexOf(marker, pos);
    while (idx !== -1) {
      const bounds = lineBoundsAt(buffer, idx);
      matchedStarts.push(bounds.start);
      idx = bounds.end < buffer.length ? buffer.indexOf(marker, bounds.end + 1) : -1;
    }
  }
  if (matchedStarts.length > 1) {
    matchedStarts.sort((left, right) => left - right);
  }
  let previousStart = -1;
  for (const start of matchedStarts) {
    if (start === previousStart) continue;
    previousStart = start;
    const nl = buffer.indexOf(0x0a, start);
    const end = nl === -1 ? buffer.length : nl;
    const raw = buffer.subarray(start, end).toString('utf8').trim();
    if (raw) consumeScannedLine(raw, state);
  }
  return true;
}

function processCandidateLineBuffer(slice: Buffer, state: ScanAccumulator): boolean {
  if (slice.length === 0) return true;
  if (state.id === undefined) {
    const raw = slice.toString('utf8').trim();
    return raw ? consumeScannedLine(raw, state) : true;
  }
  const mayBeInfoOrLineage = slice.indexOf(INFO_MARKER) !== -1 || slice.indexOf(LINEAGE_MARKER) !== -1;
  if (state.firstPrompt !== undefined) {
    if (!mayBeInfoOrLineage) return true;
  } else if (!mayBeInfoOrLineage && !(slice.indexOf(MESSAGE_MARKER) !== -1 && slice.indexOf(USER_MARKER) !== -1)) {
    return true;
  }
  const raw = slice.toString('utf8').trim();
  return raw ? consumeScannedLine(raw, state) : true;
}

async function scanLargeFileInto(filePath: string, state: ScanAccumulator): Promise<boolean> {
  const handle = await fs.promises.open(filePath, 'r');
  const chunk = Buffer.allocUnsafe(LARGE_SCAN_CHUNK_BYTES);
  let carry: Buffer = Buffer.alloc(0);
  let skipUntilNewline = false;
  try {
    while (true) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead <= 0) break;
      const view = chunk.subarray(0, bytesRead);
      let pos = 0;
      if (skipUntilNewline) {
        const nl = view.indexOf(0x0a, 0);
        if (nl === -1) continue;
        skipUntilNewline = false;
        pos = nl + 1;
      }
      while (pos < view.length) {
        const nl = view.indexOf(0x0a, pos);
        if (nl === -1) {
          const tail = view.subarray(pos);
          if (state.id !== undefined && state.firstPrompt !== undefined && carry.length + tail.length > MAX_SKIPPABLE_LINE_BYTES) {
            const combined = carry.length > 0 ? Buffer.concat([carry, tail]) : tail;
            if (combined.indexOf(INFO_MARKER) === -1 && combined.indexOf(LINEAGE_MARKER) === -1) {
              carry = Buffer.alloc(0);
              skipUntilNewline = true;
              break;
            }
          }
          carry = carry.length > 0 ? Buffer.concat([carry, tail]) : Buffer.from(tail);
          break;
        }
        const piece = view.subarray(pos, nl);
        pos = nl + 1;
        const fullLine = carry.length > 0 ? Buffer.concat([carry, piece]) : piece;
        carry = Buffer.alloc(0);
        if (!processCandidateLineBuffer(fullLine, state)) return false;
      }
    }
    if (!skipUntilNewline && carry.length > 0) {
      if (!processCandidateLineBuffer(carry, state)) return false;
    }
  } finally {
    await handle.close();
  }
  return state.id !== undefined;
}

async function scanSessionFile(filePath: string): Promise<ScannedSession | null> {
  let stats: fs.Stats;
  try {
    stats = await fs.promises.stat(filePath);
  } catch {
    return null;
  }
  const cached = scanCache.get(filePath);
  if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
    return cached.value;
  }
  const state: ScanAccumulator = {
    id: undefined,
    cwd: '',
    firstPrompt: undefined,
    name: undefined,
    lineage: undefined,
  };
  try {
    const ok = stats.size <= SMALL_SCAN_FILE_BYTES
      ? scanBufferInto(await fs.promises.readFile(filePath), state)
      : await scanLargeFileInto(filePath, state);
    if (!ok || state.id === undefined) return null;
  } catch {
    return null;
  }
  const tailName = latestSessionName(filePath, stats.size);
  const value: ScannedSession = {
    path: filePath,
    id: state.id,
    cwd: state.cwd,
    name: tailName ?? state.name,
    firstPrompt: state.firstPrompt,
    lineage: state.lineage,
    mtimeMs: stats.mtimeMs,
  };
  if (scanCache.size >= SESSION_SCAN_CACHE_LIMIT) {
    const oldest = scanCache.keys().next().value;
    if (oldest !== undefined) scanCache.delete(oldest);
  }
  scanCache.set(filePath, { mtimeMs: stats.mtimeMs, size: stats.size, value });
  return value;
}

export async function discoverSessions(): Promise<ScannedSession[]> {
  const root = sessionsRoot();
  let directories: fs.Dirent[];
  try {
    directories = await fs.promises.readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of directories) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const directory = path.join(root, entry.name);
    try {
      const children = await fs.promises.readdir(directory);
      for (const child of children) {
        if (child.endsWith('.jsonl')) files.push(path.join(directory, child));
      }
    } catch {
      continue;
    }
  }
  const scanned: Array<ScannedSession | null> = new Array(files.length).fill(null);
  let cursor = 0;
  const workerCount = Math.min(DISCOVER_CONCURRENCY, files.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (cursor < files.length) {
      const index = cursor;
      cursor += 1;
      const file = files[index];
      if (file !== undefined) scanned[index] = await scanSessionFile(file);
    }
  }));
  return scanned.filter((entry): entry is ScannedSession => entry !== null);
}

let discoveryCache: { at: number; value: Promise<ScannedSession[]> } | null = null;

export function invalidateSessionDiscoveryCache(): void {
  discoveryCache = null;
}

export function discoverSessionsThrottled(): Promise<ScannedSession[]> {
  const now = Date.now();
  if (discoveryCache && now - discoveryCache.at < 2000) return discoveryCache.value;
  const value = discoverSessions();
  discoveryCache = { at: now, value };
  return value;
}
