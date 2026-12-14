import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';


const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1'];

const readVariable = (env: NodeJS.ProcessEnv, name: string) => String(env[name] ?? env[name.toLowerCase()] ?? '').trim();

interface ProxyEnv {
  NO_PROXY: string;
  HTTP_PROXY?: string;
  HTTPS_PROXY?: string;
}

export const resolveOutboundProxyEnv = (env: NodeJS.ProcessEnv) => {
  const httpProxy = readVariable(env, 'HTTP_PROXY');
  const httpsProxy = readVariable(env, 'HTTPS_PROXY');
  if (!httpProxy && !httpsProxy) return null;
  const bypass = readVariable(env, 'NO_PROXY').split(',').map((entry) => entry.trim()).filter(Boolean);
  for (const host of LOOPBACK_HOSTS) {
    if (!bypass.includes(host)) bypass.push(host);
  }
  const proxyEnv: ProxyEnv = { NO_PROXY: bypass.join(',') };
  if (httpProxy) proxyEnv.HTTP_PROXY = httpProxy;
  if (httpsProxy) proxyEnv.HTTPS_PROXY = httpsProxy;
  return proxyEnv;
};

const hasErrorMessage = (value: unknown): value is { message?: unknown } =>
  value !== null && (typeof value === 'object' || typeof value === 'function');

export const applyOutboundProxyFromEnv = ({ env = process.env, httpModule = http }: {
  env?: NodeJS.ProcessEnv;
  httpModule?: typeof http & { setGlobalProxyFromEnv?: (env: ProxyEnv) => void };
} = {}) => {
  const proxyEnv = resolveOutboundProxyEnv(env);
  if (!proxyEnv) return false;
  env.NO_PROXY = proxyEnv.NO_PROXY;
  env.no_proxy = proxyEnv.NO_PROXY;
  try {
    httpModule.setGlobalProxyFromEnv?.(proxyEnv);
  } catch (error) {
    console.warn('Could not apply the proxy from HTTP_PROXY/HTTPS_PROXY:', hasErrorMessage(error) ? error.message || error : error);
    return false;
  }
  return true;
};

const stripIpv6Brackets = (value: string) => value.replace(/^\[(.*)\]$/, '$1');

const BRACKETED_HOST = /^\[([^\]]+)\](?::(\d+))?$/;

const ipv4ToInt = (ip: string) => ip.split('.').reduce((total, part) => total * 256 + Number(part), 0);

const canonicalIPv6 = (address: string): string | null => {
  if (!net.isIPv6(address)) return address;
  return URL.parse(`http://[${address}]`)?.hostname.slice(1, -1) ?? null;
};

const parseBypassEntry = (entry: string): { host: string; port: string | null } | null => {
  const bracketed = BRACKETED_HOST.exec(entry);
  if (bracketed) {
    const host = canonicalIPv6(bracketed[1] ?? '');
    return host === null ? null : { host, port: bracketed[2] ?? null };
  }
  if (net.isIPv6(entry)) {
    const host = canonicalIPv6(entry);
    return host === null ? null : { host, port: null };
  }
  const separator = entry.lastIndexOf(':');
  if (separator === -1 || !/^\d+$/.test(entry.slice(separator + 1))) return { host: entry, port: null };
  return { host: entry.slice(0, separator), port: entry.slice(separator + 1) };
};

const bypassHostMatches = (host: string, pattern: string): boolean => {
  if (pattern === '*' || pattern === host) return true;
  if (pattern.startsWith('.') && (host === pattern.slice(1) || host.endsWith(pattern))) return true;
  if (pattern.startsWith('*.') && host.endsWith(pattern.slice(1))) return true;
  if (!pattern.includes('-') || !net.isIPv4(host)) return false;
  const [start = '', end = ''] = pattern.split('-').map((part) => part.trim());
  return net.isIPv4(start) && net.isIPv4(end) && ipv4ToInt(host) >= ipv4ToInt(start) && ipv4ToInt(host) <= ipv4ToInt(end);
};

const noProxyMatches = (url: URL, noProxy: string) => {
  const host = stripIpv6Brackets(url.hostname.toLowerCase());
  const port = url.port || (url.protocol === 'wss:' || url.protocol === 'https:' ? '443' : '80');
  return noProxy.split(',').some((raw) => {
    const entry = raw.trim().toLowerCase();
    if (!entry) return false;
    const parsedEntry = parseBypassEntry(entry);
    if (parsedEntry === null) return false;
    return (parsedEntry.port === null || parsedEntry.port === port) && bypassHostMatches(host, parsedEntry.host);
  });
};

export const resolveWebSocketProxy = (url: string, env: NodeJS.ProcessEnv = process.env) => {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const forwarded = resolveOutboundProxyEnv(env);
  if (!forwarded) return null;
  const noProxy = forwarded.NO_PROXY;
  if (noProxyMatches(parsed, noProxy)) return null;
  const proxyUrl = parsed.protocol === 'wss:'
    ? forwarded.HTTPS_PROXY || forwarded.HTTP_PROXY
    : forwarded.HTTP_PROXY;
  return proxyUrl ? { proxyUrl, target: parsed } : null;
};

export const createWebSocketProxyAgent = (url: string, env: NodeJS.ProcessEnv = process.env) => {
  const resolved = resolveWebSocketProxy(url, env);
  if (!resolved) return null;
  const { proxyUrl, target } = resolved;
  let proxy: URL;
  try {
    proxy = new URL(proxyUrl);
  } catch {
    return null;
  }
  if (!proxy.hostname || (proxy.protocol !== 'http:' && proxy.protocol !== 'https:')) {
    return null;
  }
  const secure = target.protocol === 'wss:';
  const targetHost = stripIpv6Brackets(target.hostname);
  const targetPort = target.port || (secure ? '443' : '80');
  const agent = secure ? new https.Agent({ keepAlive: false }) : new http.Agent({ keepAlive: false });
  const proxyTransport = proxy.protocol === 'https:' ? https : http;
  interface ProxyConnectHeaders {
    host: string;
    'proxy-authorization'?: string;
    [header: string]: string | undefined;
  }
  const headers: ProxyConnectHeaders = { host: `${target.hostname}:${targetPort}` };
  if (proxy.username || proxy.password) {
    let user = '';
    let pass = '';
    try {
      user = decodeURIComponent(proxy.username);
      pass = decodeURIComponent(proxy.password);
    } catch {
      return null;
    }
    headers['proxy-authorization'] = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  }

  agent.createConnection = (_options, callback) => {
    const request = proxyTransport.request({
      host: stripIpv6Brackets(proxy.hostname),
      port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers,
    });
    request.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        callback?.(new Error(`Proxy CONNECT failed with ${response.statusCode ?? 'unknown status'}`), socket);
        return;
      }
      if (head && head.length > 0) {
        socket.unshift(head);
      }
      if (secure) {
        const servername = net.isIP(targetHost) ? undefined : targetHost;
        const tlsSocket = tls.connect(servername ? { socket, servername } : { socket });
        callback?.(null, tlsSocket);
      } else {
        callback?.(null, socket);
      }
    });
    // SAFETY: the agent reads the socket only when the first argument is null.
    request.once('error', (error) => callback?.(error, null as never));
    request.end();
    return undefined;
  };
  return agent;
};

export const createProxyWebSocket = <Socket>(
  url: string,
  WebSocketImpl: new (url: string, options?: { agent?: http.Agent | https.Agent }) => Socket,
  env: NodeJS.ProcessEnv = process.env,
) => {
  const agent = createWebSocketProxyAgent(url, env);
  return agent ? new WebSocketImpl(url, { agent }) : new WebSocketImpl(url);
};
