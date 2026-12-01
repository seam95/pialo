import { describe, expect, it } from 'vitest';

import { consumeRelayProof, hasRelayProvenance, RELAY_PROOF_HEADER, relayProofHeaders } from './provenance.js';

describe('relay provenance', () => {
  it('marks a request only after consuming the process proof and removes the header', () => {
    const headers = { ...relayProofHeaders() };
    const request = { headers };

    expect(hasRelayProvenance(request)).toBe(false);
    expect(headers[RELAY_PROOF_HEADER]).toBeTypeOf('string');

    consumeRelayProof(request);

    expect(hasRelayProvenance(request)).toBe(true);
    expect(headers[RELAY_PROOF_HEADER]).toBeUndefined();
  });

  it('rejects missing, malformed and duplicated proofs', () => {
    for (const value of [undefined, '', 'not-the-proof', `${relayProofHeaders()[RELAY_PROOF_HEADER]}x`]) {
      const request = { headers: { [RELAY_PROOF_HEADER]: value } };
      consumeRelayProof(request);
      expect(hasRelayProvenance(request)).toBe(false);
      expect(request.headers[RELAY_PROOF_HEADER]).toBeUndefined();
    }
  });

  it('does not trust a header that was never consumed', () => {
    const request = { headers: { [RELAY_PROOF_HEADER]: relayProofHeaders()[RELAY_PROOF_HEADER] } };
    expect(hasRelayProvenance(request)).toBe(false);
  });
});
