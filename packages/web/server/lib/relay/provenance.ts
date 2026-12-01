import { randomBytes, timingSafeEqual } from 'node:crypto';

import type { IncomingHttpHeaders } from 'node:http';

export const RELAY_PROOF_HEADER = 'x-pialo-relay-proof';

const RELAY_PROOF = randomBytes(32).toString('base64url');
const verifiedRequests = new WeakSet<object>();

export interface RelayProofRequest {
  headers: IncomingHttpHeaders;
}

const firstHeaderValue = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const isString = (value: unknown): value is string => typeof value === 'string';

export const relayProofHeaders = () => ({
  [RELAY_PROOF_HEADER]: RELAY_PROOF,
});

export const consumeRelayProof = (req: RelayProofRequest) => {
  const headers = req.headers;
  const value = firstHeaderValue(headers[RELAY_PROOF_HEADER]);
  delete headers[RELAY_PROOF_HEADER];
  if (!isString(value)) return;

  const expected = Buffer.from(RELAY_PROOF);
  const actual = Buffer.from(value);
  if (actual.length !== expected.length) return;
  if (!timingSafeEqual(actual, expected)) return;
  verifiedRequests.add(req);
};

export interface RelayProvenanceCarrier {
  headers?: IncomingHttpHeaders | undefined;
}

export const hasRelayProvenance = (req: RelayProvenanceCarrier | null | undefined): boolean => (
  req !== null && req !== undefined && verifiedRequests.has(req)
);
