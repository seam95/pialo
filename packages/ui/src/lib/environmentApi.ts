import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';


export const ENVIRONMENT_VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

const userEnvironmentSchema = z.object({
  names: z.array(z.string()),
});

type UserEnvironment = z.infer<typeof userEnvironmentSchema>;

export type EnvironmentVariablesPatch = Record<string, string | null>;

const readJson = async <T>(response: Response, schema: z.ZodType<T>, failure: string): Promise<T> => {
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = z.object({ error: z.string() }).safeParse(body);
    throw new Error(message.success ? message.data.error : `${failure}: ${response.status}`);
  }
  return schema.parse(await response.json());
};

type EnvironmentUpdate = { variables: EnvironmentVariablesPatch };

const jsonHeaders = { 'Content-Type': 'application/json', Accept: 'application/json' };

const putRequest = (update: EnvironmentUpdate): RequestInit => ({
  method: 'PUT',
  headers: jsonHeaders,
  body: JSON.stringify(update),
});

export const fetchUserEnvironment = async (): Promise<UserEnvironment> => readJson(
  await runtimeFetch('/api/environment', { headers: { Accept: 'application/json' } }),
  userEnvironmentSchema,
  'Failed to read environment variables',
);

export const updateUserEnvironment = async (variables: EnvironmentVariablesPatch): Promise<UserEnvironment> => readJson(
  await runtimeFetch('/api/environment', putRequest({ variables })),
  userEnvironmentSchema,
  'Failed to save environment variables',
);
