import type { Application } from '../shared/http-contracts.js';

const isAddressInfo = (value: unknown): value is { port: number } => (
  value !== null && typeof value === 'object' && 'port' in value && typeof value.port === 'number'
);

export const allocateLoopbackPort = async () => {
  const net = await import('node:net');
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      try {
        const address = server.address();
        const port = isAddressInfo(address) ? address.port : 0;
        server.close(() => {
          resolve(port);
        });
      } catch (error) {
        try {
          server.close();
        } catch {
          void 0;
        }
        reject(error);
      }
    });
  });
};

export interface FreePortRouteDependencies {
  allocatePort?: () => Promise<number>;
}

export const registerFreePortRoute = (app: Application, dependencies: FreePortRouteDependencies = {}) => {
  const { allocatePort = allocateLoopbackPort } = dependencies;
  app.get('/api/system/free-port', async (_req, res) => {
    try {
      const port = await allocatePort();
      if (!Number.isFinite(port) || port <= 0) {
        return res.status(500).json({ error: 'Failed to allocate port' });
      }
      return res.json({ port });
    } catch (error) {
      const message = error instanceof Error ? error.message : undefined;
      return res.status(500).json({ error: message || 'Failed to allocate port' });
    }
  });
};
