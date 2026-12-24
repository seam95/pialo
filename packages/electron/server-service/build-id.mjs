import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const serverBuildSchema = z.object({ server: z.string().min(1) });

const serverBuildOf = (entryPath) => {
  try {
    const raw = fs.readFileSync(path.join(path.dirname(entryPath), 'server-build.json'), 'utf8');
    const parsed = serverBuildSchema.safeParse(JSON.parse(raw));
    return parsed.success ? `+${parsed.data.server}` : '';
  } catch {
    return '';
  }
};

export const serviceBuildId = (appVersion, entryPath) => {
  try {
    const digest = crypto.createHash('sha256').update(fs.readFileSync(entryPath)).digest('hex').slice(0, 12);
    return `${appVersion}+${digest}${serverBuildOf(entryPath)}`;
  } catch {
    return appVersion;
  }
};
