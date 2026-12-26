import { getRelativeFilePath, normalizeFilePath, toAbsoluteFilePath } from '@/lib/path-utils';
import { isFileChangeTool, isPatchTool } from '@/lib/pi/tools';
import type { TurnSnapshotDiff } from '@/components/views/turnSnapshotDiff';
import { countPatch, toolInputPathSchema, toolMetadataPatchSchema } from './liveActivitySummary';
import type { ChatMessageEntry } from './types';

export type TurnDiffExtraction = {
  diffs: TurnSnapshotDiff[];
  unverifiedFiles: string[];
  turnId: string | null;
};

type AccumulatedFile = {
  path: string;
  patch?: string;
  additions: number;
  deletions: number;
  status: TurnSnapshotDiff['status'];
  patchCount: number;
  unverified: boolean;
};

const toStatus = (rawType?: string, rawStatus?: string): TurnSnapshotDiff['status'] => {
  const value = (rawType ?? rawStatus ?? '').toLowerCase();
  if (value === 'add' || value === 'added' || value === 'create') return 'added';
  if (value === 'delete' || value === 'deleted' || value === 'remove') return 'deleted';
  return 'modified';
};

export function extractTurnDiffSnapshot(
  assistantMessages: readonly ChatMessageEntry[],
  rootDirectory: string,
  turnId: string | null,
): TurnDiffExtraction {
  const byPath = new Map<string, AccumulatedFile>();
  const seenCalls = new Set<string>();

  for (const message of assistantMessages) {
    for (const part of message.parts) {
      if (part.type !== 'tool') continue;
      const callKey = `${message.info.id}:${part.callID || part.id}`;
      if (seenCalls.has(callKey)) continue;
      seenCalls.add(callKey);
      if (part.state.status !== 'completed') continue;
      if (!isFileChangeTool(part.tool)) continue;

      const metadata = 'metadata' in part.state ? toolMetadataPatchSchema.safeParse(part.state.metadata).data : undefined;
      const input = toolInputPathSchema.safeParse(part.state.input).data;
      const entries = metadata?.files?.filter((entry) => entry !== null);
      const files = entries?.length ? entries : [metadata?.filediff ?? {}];

      for (const file of files) {
        const rawPath = file.movePath ?? file.file ?? file.filePath ?? file.relativePath
          ?? (isPatchTool(part.tool) ? undefined : input?.path ?? input?.filePath ?? input?.file_path);
        if (!rawPath) continue;
        const normalized = normalizeFilePath(toAbsoluteFilePath(rootDirectory, rawPath));
        const relativePath = getRelativeFilePath(normalized, rootDirectory) || rawPath;
        const patch = file.patch ?? file.diff ?? (files.length === 1 ? (metadata?.patch ?? metadata?.diff) : undefined);
        const counts = countPatch(patch)
          ?? (file.additions !== undefined && file.deletions !== undefined
            ? { additions: file.additions, deletions: file.deletions }
            : undefined);

        const existing = byPath.get(relativePath);
        if (!existing) {
          byPath.set(relativePath, {
            path: relativePath,
            patch,
            additions: counts?.additions ?? 0,
            deletions: counts?.deletions ?? 0,
            status: toStatus(file.type, file.status),
            patchCount: patch ? 1 : 0,
            unverified: !patch,
          });
          continue;
        }

        if (existing.unverified) {
          existing.patch = undefined;
          existing.patchCount += patch ? 1 : 0;
        } else if (patch && existing.patchCount >= 1) {
          existing.patch = undefined;
          existing.unverified = true;
          existing.patchCount += 1;
        } else if (patch) {
          existing.patch = patch;
          existing.patchCount = 1;
        } else {
          existing.unverified = true;
        }
        if (counts) {
          existing.additions += counts.additions;
          existing.deletions += counts.deletions;
        }
      }
    }
  }

  const diffs: TurnSnapshotDiff[] = [];
  const unverifiedFiles: string[] = [];
  for (const record of byPath.values()) {
    if (record.unverified || !record.patch) {
      unverifiedFiles.push(record.path);
      continue;
    }
    diffs.push({
      file: record.path,
      patch: record.patch,
      status: record.status,
      additions: record.additions,
      deletions: record.deletions,
    });
  }

  return { diffs, unverifiedFiles, turnId };
}
