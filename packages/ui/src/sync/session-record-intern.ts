import type { GlobalSessionRecord } from '@/stores/globalSessions';

const MAX_VERSIONS = 4;
const versions = new Map<string, WeakRef<GlobalSessionRecord>[]>();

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
  for (const reference of current) {
    const value = reference.deref();
    if (!value) continue;
    if (isEqual(value, record)) {
      alive.push(reference);
      versions.set(key, alive);
      return value;
    }
    alive.push(reference);
  }
  const reference = new WeakRef(record);
  alive.push(reference);
  while (alive.length > MAX_VERSIONS) alive.shift();
  versions.set(key, alive);
  return record;
};

export const internedSessionRecordCount = (): number => versions.size;
