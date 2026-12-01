import { afterEach, describe, expect, it } from 'vitest';

import { consumeRelayProof, relayProofHeaders } from '../relay/provenance.js';
import { rateLimitKey, RELAY_RATE_LIMIT_KEY } from './client-address.js';

const request = ({ peer = '203.0.113.7', forwarded, proof = false } = {}) => {
  const req = {
    headers: forwarded ? { 'x-forwarded-for': forwarded } : {},
    socket: { remoteAddress: peer },
  };
  if (proof) {
    Object.assign(req.headers, relayProofHeaders());
    consumeRelayProof(req);
  }
  return req;
};

afterEach(() => {
  delete process.env.PIALO_TRUSTED_PROXY_HOPS;
});

describe('client address for rate limiting', () => {
  it('uses the real connection peer and ignores a forged forwarding header', () => {
    expect(rateLimitKey(request({ forwarded: '198.51.100.9' }), 'no-ip')).toBe('203.0.113.7');
  });

  it('follows a configured trusted proxy chain from the right', () => {
    process.env.PIALO_TRUSTED_PROXY_HOPS = '1';
    expect(rateLimitKey(request({ peer: '127.0.0.1', forwarded: '198.51.100.9' }), 'no-ip')).toBe('198.51.100.9');

    process.env.PIALO_TRUSTED_PROXY_HOPS = '2';
    expect(rateLimitKey(request({
      peer: '10.0.0.2',
      forwarded: '198.51.100.9, 10.0.0.3',
    }), 'no-ip')).toBe('198.51.100.9');
  });

  it('ignores the forwarding header when the peer is not a trusted proxy', () => {
    process.env.PIALO_TRUSTED_PROXY_HOPS = '1';
    expect(rateLimitKey(request({ peer: '198.51.100.1', forwarded: '203.0.113.50' }), 'no-ip')).toBe('198.51.100.1');
  });

  it('collapses proven relay requests into one shared bucket', () => {
    const first = request({ peer: '127.0.0.1', proof: true });
    const second = request({ peer: '127.0.0.1', forwarded: '198.51.100.9', proof: true });

    expect(rateLimitKey(first, 'no-ip')).toBe(RELAY_RATE_LIMIT_KEY);
    expect(rateLimitKey(second, 'no-ip')).toBe(RELAY_RATE_LIMIT_KEY);
  });

  it('keeps the fallback when no address is available', () => {
    expect(rateLimitKey({ headers: {} }, 'rate-limit:no-ip')).toBe('rate-limit:no-ip');
  });
});
