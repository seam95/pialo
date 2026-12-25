import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseCodesignIdentities,
  resolveMacOfflineSigningIdentity,
  selectLocalMacSigningIdentity,
} from './mac-signing.mjs';

test('parses valid macOS codesigning identities and ignores revoked or expired ones', () => {
  const sample = [
    '  1) 6A080E1A22EFEF82279CA5D149ADEEC8C14DBDBE "Local Codesign"',
    '  2) 66CF51B99A191D318F9CD3C880FB385C73FCC327 "Apple Development: Dev User (TEAM123)"',
    '  3) 1111111111111111111111111111111111111111 "Developer ID Application: Revoked (TEAM999)" (CSSMERR_TP_CERT_REVOKED)',
    '  4) 66CF51B99A191D318F9CD3C880FB385C73FCC327 "Apple Development: Dev User (TEAM123)"',
    '     4 valid identities found',
  ].join('\n');

  assert.deepEqual(parseCodesignIdentities(sample), [
    'Local Codesign',
    'Apple Development: Dev User (TEAM123)',
  ]);
});

test('prefers Developer ID Application, then Apple Development, then other local identities', () => {
  assert.equal(
    selectLocalMacSigningIdentity([
      'Local Codesign',
      'Apple Development: Dev User (TEAM123)',
      'Developer ID Application: Org (TEAM456)',
    ]),
    'Developer ID Application: Org (TEAM456)',
  );
  assert.equal(
    selectLocalMacSigningIdentity(['Local Codesign', 'Apple Development: Dev User (TEAM123)']),
    'Apple Development: Dev User (TEAM123)',
  );
  assert.equal(selectLocalMacSigningIdentity(['Local Codesign']), 'Local Codesign');
  assert.equal(selectLocalMacSigningIdentity([]), null);
});

test('resolves offline macOS signing identity by preferring local identity with ad-hoc fallback and opt-out', () => {
  const neverCalled = () => {
    throw new Error('listIdentities should not be called when ad-hoc is explicitly requested');
  };
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: undefined,
      platform: 'darwin',
      listIdentities: () => ['Local Codesign', 'Apple Development: Dev User (TEAM123)'],
    }),
    'Apple Development: Dev User (TEAM123)',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: '',
      platform: 'darwin',
      listIdentities: () => ['Local Codesign', 'Apple Development: Dev User (TEAM123)'],
    }),
    'Apple Development: Dev User (TEAM123)',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: undefined,
      platform: 'darwin',
      listIdentities: () => [],
    }),
    '-',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: '',
      platform: 'darwin',
      listIdentities: () => [],
    }),
    '-',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: undefined,
      platform: 'linux',
      listIdentities: () => ['Apple Development: Dev User (TEAM123)'],
    }),
    '-',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: '',
      platform: 'linux',
      listIdentities: () => ['Apple Development: Dev User (TEAM123)'],
    }),
    '-',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: 'adhoc',
      platform: 'darwin',
      listIdentities: neverCalled,
    }),
    '-',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: '-',
      platform: 'darwin',
      listIdentities: neverCalled,
    }),
    '-',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: 'auto',
      platform: 'darwin',
      listIdentities: () => ['Local Codesign', 'Apple Development: Dev User (TEAM123)'],
    }),
    'Apple Development: Dev User (TEAM123)',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: 'auto',
      platform: 'darwin',
      listIdentities: () => [],
    }),
    '-',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({
      requested: 'auto',
      platform: 'linux',
      listIdentities: () => ['Apple Development: Dev User (TEAM123)'],
    }),
    '-',
  );
  assert.equal(
    resolveMacOfflineSigningIdentity({ requested: 'Custom Signing Cert', platform: 'darwin' }),
    'Custom Signing Cert',
  );
});
