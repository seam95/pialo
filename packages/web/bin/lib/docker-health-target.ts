import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { z } from 'zod';
import { isString } from '../../server/lib/shared/object-guards.js';

export interface DockerHealthTarget {
  address: string;
  port: number;
  instanceId: string;
}

export interface DockerHealthResponse {
  status?: string;
  runtime?: string;
  containerInstanceId?: string;
}

const dockerHealthTargetSchema = z.object({
  address: z.string().min(1),
  port: z.number().int().min(1).max(65535),
  instanceId: z.string().min(1),
});

export function publishDockerHealthTarget(server: Server, targetPath: string | undefined): string | undefined {
  if (!targetPath) return undefined;

  const instanceId = randomUUID();
  server.once('listening', () => {
    const bound = server.address();
    if (bound === null || isString(bound)) return;
    try {
      writeFileSync(targetPath, JSON.stringify({
        address: bound.address,
        port: bound.port,
        instanceId,
      }), { mode: 0o600, flag: 'wx' });
    } catch (error) {
      console.warn('Could not publish the Docker health target:', error);
    }
  });
  return instanceId;
}

export function parseDockerHealthTarget(raw: string): DockerHealthTarget | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = dockerHealthTargetSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

export function buildDockerHealthUrl(target: DockerHealthTarget): string {
  const host = target.address === '0.0.0.0'
    ? '127.0.0.1'
    : target.address === '::'
      ? '::1'
      : target.address;
  const formattedHost = host.includes(':') ? `[${host}]` : host;
  return `http://${formattedHost}:${target.port}/health`;
}

export function matchesDockerHealthResponse(payload: DockerHealthResponse, target: DockerHealthTarget): boolean {
  return payload.status === 'ok'
    && payload.runtime === 'web'
    && payload.containerInstanceId === target.instanceId;
}
