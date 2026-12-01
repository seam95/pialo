import { hasRelayProvenance } from '../relay/provenance.js';

export interface ClientAddressRequest {
  headers: NodeJS.Dict<string | string[]>;
  socket?: { remoteAddress?: string | undefined } | undefined;
  ip?: string | undefined;
}

export const RELAY_RATE_LIMIT_KEY = 'relay';

const DEFAULT_TRUSTED_PROXY_HOPS = 0;

const trustedProxyHops = () => {
  const raw = Number.parseInt(process.env.PIALO_TRUSTED_PROXY_HOPS ?? '', 10);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : DEFAULT_TRUSTED_PROXY_HOPS;
};

const normalizeAddress = (value: string | undefined) => {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
};

const isLoopbackAddress = (value: string) => value === '::1' || value.startsWith('127.');

const isPrivateIpv4 = (value: string) => {
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => Number.parseInt(part, 10));
  if (octets.some((octet) => !Number.isSafeInteger(octet) || octet < 0 || octet > 255)) return false;
  const [first, second] = octets;
  if (first === 10) return true;
  if (first === 172 && second !== undefined && second >= 16 && second <= 31) return true;
  if (first === 192 && second === 168) return true;
  if (first === 169 && second === 254) return true;
  return false;
};

const isPrivateIpv6 = (value: string) => {
  const normalized = value.toLowerCase();
  return normalized === '::1' || normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80');
};

const isTrustedProxyAddress = (value: string) => (
  isLoopbackAddress(value) || isPrivateIpv4(value) || isPrivateIpv6(value)
);

const forwardedChain = (value: string | string[] | undefined) => {
  const raw = Array.isArray(value) ? value.join(',') : value;
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => normalizeAddress(entry))
    .filter((entry): entry is string => Boolean(entry));
};

export const rateLimitKey = (req: ClientAddressRequest, noIpFallback: string) => {
  const peer = normalizeAddress(req.socket?.remoteAddress) ?? normalizeAddress(req.ip);
  if (!peer) return noIpFallback;

  if (hasRelayProvenance(req) && isLoopbackAddress(peer)) {
    return RELAY_RATE_LIMIT_KEY;
  }

  const hops = trustedProxyHops();
  if (hops > 0 && isTrustedProxyAddress(peer)) {
    const chain = forwardedChain(req.headers['x-forwarded-for']);
    const client = chain[chain.length - hops];
    if (client) return client;
  }

  return peer;
};
