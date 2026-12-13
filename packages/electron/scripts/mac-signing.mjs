import { execFileSync } from 'node:child_process';

const IDENTITY_LINE_RE = /^\s*\d+\)\s+[0-9A-Fa-f]{40}\s+"([^"]+)"(?:\s+\(([^)]+)\))?/;

export const parseCodesignIdentities = (output) => {
  const identities = [];
  const seen = new Set();
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const match = IDENTITY_LINE_RE.exec(line);
    if (!match) continue;
    const [, name, warning] = match;
    if (!name || seen.has(name)) continue;
    if (warning && /REVOKED|EXPIRED|CSSMERR/i.test(warning)) continue;
    seen.add(name);
    identities.push(name);
  }
  return identities;
};

export const selectLocalMacSigningIdentity = (identities) => {
  const list = Array.isArray(identities) ? identities.filter(Boolean) : [];
  if (list.length === 0) return null;
  for (const prefix of ['Developer ID Application:', 'Apple Development:']) {
    const match = list.find((name) => name.startsWith(prefix));
    if (match) return match;
  }
  return list[0];
};

export const listLocalMacSigningIdentities = (runSecurity = () => execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
})) => {
  try {
    return parseCodesignIdentities(runSecurity());
  } catch {
    return [];
  }
};

export const resolveMacOfflineSigningIdentity = ({
  requested,
  platform = process.platform,
  listIdentities = listLocalMacSigningIdentities,
} = {}) => {
  const trimmed = String(requested ?? '').trim();
  if (!trimmed || trimmed === '-' || trimmed.toLowerCase() === 'adhoc') {
    return '-';
  }
  if (trimmed.toLowerCase() === 'auto') {
    if (platform !== 'darwin') return '-';
    return selectLocalMacSigningIdentity(listIdentities()) ?? '-';
  }
  return trimmed;
};
