import type { GlobalSessionRecord } from '@/stores/globalSessions';

const MAX_VERSIONS = 4;
const versions = new Map<string, WeakRef<GlobalSessionRecord>[]>();
type InternFinalizerHeldValue = { key: string; ref: WeakRef<GlobalSessionRecord> };
const versionRegistry = typeof FinalizationRegistry === 'function'
  ? new FinalizationRegistry<InternFinalizerHeldValue>(({ key, ref }) => {
    const list = versions.get(key);
    if (!list) return;
    const remaining = list.filter((entry) => entry !== ref && entry.deref() !== undefined);
    if (remaining.length === 0) {
      versions.delete(key);
    } else {
      versions.set(key, remaining);
    }
  })
  : null;

const isEqual = (left: unknown, right: unknown): boolean => {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left)) {
    if (!Array.isArray(right)) return false;
    return left.length === right.length && left.every((value, index) => isEqual(value, right[index]));
  }
  if (Array.isArray(right)) return false;
  const rightEntries = new Map(Object.entries(right));
  const leftEntries = Object.entries(left);
  if (leftEntries.length !== rightEntries.size) return false;
  return leftEntries.every(([key, value]) => rightEntries.has(key) && isEqual(value, rightEntries.get(key)));
};

export const internSessionRecord = (
  runtimeKey: string,
  record: GlobalSessionRecord,
): GlobalSessionRecord => {
  const key = `${runtimeKey}\u0000${record.id}`;
  const current = versions.get(key) ?? [];
  const alive: WeakRef<GlobalSessionRecord>[] = [];
  let matched: GlobalSessionRecord | null = null;
  for (const reference of current) {
    const value = reference.deref();
    if (!value) continue;
    alive.push(reference);
    if (!matched && isEqual(value, record)) matched = value;
  }
  if (matched) {
    if (alive.length > 0) versions.set(key, alive);
    else versions.delete(key);
    return matched;
  }
  const reference = new WeakRef(record);
  versionRegistry?.register(record, { key, ref: reference });
  alive.push(reference);
  while (alive.length > MAX_VERSIONS) alive.shift();
  versions.set(key, alive);
  return record;
};
