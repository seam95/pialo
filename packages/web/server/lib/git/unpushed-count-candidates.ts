export type UnpublishedBaseCandidate = {
  ref: string;
  fullRef: string;
};

export function buildUnpublishedBaseRefCandidates(
  originHead: string,
  currentBranch: string,
): UnpublishedBaseCandidate[] {
  const candidates: UnpublishedBaseCandidate[] = [];
  const seen = new Set<string>();
  const add = (ref: string, fullRef: string) => {
    if (!ref || ref === currentBranch || seen.has(ref)) return;
    seen.add(ref);
    candidates.push({ ref, fullRef });
  };

  const trimmedOriginHead = originHead.trim();
  if (trimmedOriginHead) {
    const shortRef = trimmedOriginHead.replace(/^refs\/remotes\//, '');
    const fullRef = trimmedOriginHead.startsWith('refs/') ? trimmedOriginHead : `refs/remotes/${shortRef}`;
    add(shortRef, fullRef);
  }

  add('origin/main', 'refs/remotes/origin/main');
  add('origin/master', 'refs/remotes/origin/master');
  add('main', 'refs/heads/main');
  add('master', 'refs/heads/master');
  return candidates;
}

export function pickExistingUnpublishedBaseRef(
  candidates: readonly UnpublishedBaseCandidate[],
  existingFullRefs: ReadonlySet<string>,
): string | null {
  for (const candidate of candidates) {
    if (existingFullRefs.has(candidate.fullRef)) return candidate.ref;
  }
  return null;
}
