import { parseUrlSafely } from '@/lib/url';

export type LinkIconSpec =
  | { name: 'github'; publicHost?: undefined }
  | { name: 'global'; publicHost?: string };

const PRIVATE_HOST_LABELS = new Set([
  'corp',
  'internal',
  'intranet',
  'private',
  'localhost',
  'local',
  'lan',
  'localdomain',
  'home',
]);

const PRIVATE_HOST_SUFFIXES = [
  '.onion',
  '.invalid',
  '.test',
  '.example',
  '.alt',
  '.arpa',
  '.ts.net',
];

const IPV4_LITERAL_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PUBLIC_TLD_RE = /\.[a-z]{2,63}$/;

const isNumericOrIpv6Host = (hostname: string): boolean => (
  IPV4_LITERAL_RE.test(hostname) || hostname.includes(':') || hostname.startsWith('[')
);

const isPrivateOrNonPublicHost = (hostname: string): boolean => {
  if (!hostname || hostname.length > 253 || hostname.endsWith('.') || !hostname.includes('.')) return true;
  if (isNumericOrIpv6Host(hostname)) return true;
  if (!PUBLIC_TLD_RE.test(hostname)) return true;
  const labels = hostname.split('.');
  if (labels.some((label) => !DNS_LABEL_RE.test(label) || PRIVATE_HOST_LABELS.has(label))) return true;
  return PRIVATE_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
};

export const classifyLinkIcon = (href: string): LinkIconSpec | null => {
  const parsed = parseUrlSafely(href.trim());
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'github.com' || hostname.endsWith('.github.com')) {
    return { name: 'github' };
  }
  if (parsed.username || parsed.password || isPrivateOrNonPublicHost(hostname)) {
    return { name: 'global' };
  }
  return { name: 'global', publicHost: hostname };
};
