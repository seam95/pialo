import http from 'node:http';
import https from 'node:https';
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

const noProxyMatches = (hostname: string, noProxy: string) => {
  const host = hostname.toLowerCase();
  return noProxy.split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean).some((entry) => {
    if (entry === '*') return true;
    const candidate = entry.startsWith('.') ? entry.slice(1) : entry;
    return host === candidate || host.endsWith(`.${candidate}`);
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
  if (noProxyMatches(parsed.hostname, noProxy)) return null;
  const proxyUrl = parsed.protocol === 'wss:'
    ? forwarded.HTTPS_PROXY || forwarded.HTTP_PROXY
    : forwarded.HTTP_PROXY;
  return proxyUrl ? { proxyUrl, target: parsed } : null;
};

export const createWebSocketProxyAgent = (url: string, env: NodeJS.ProcessEnv = process.env) => {
  const resolved = resolveWebSocketProxy(url, env);
  if (!resolved) return null;
  const { proxyUrl, target } = resolved;
  const proxy = new URL(proxyUrl);
  const secure = target.protocol === 'wss:';
  const targetPort = target.port || (secure ? '443' : '80');
  const agent = secure ? new https.Agent({ keepAlive: false }) : new http.Agent({ keepAlive: false });

  agent.createConnection = (options, callback) => {
    const request = http.request({
      host: proxy.hostname,
      port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: { host: `${target.hostname}:${targetPort}` },
    });
    request.once('connect', (response, socket) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        callback?.(new Error(`Proxy CONNECT failed with ${response.statusCode ?? 'unknown status'}`), socket);
        return;
      }
      if (secure) {
        const tlsSocket = tls.connect({ socket, servername: target.hostname });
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
