import { describe, expect, test } from 'bun:test';
import { z } from 'zod';

import { createUIStorePersistOptions } from './persistence';

const migratedSchema = z.object({
  workStatusExpandedSections: z.record(z.string(), z.boolean()),
});

describe('UI store persistence migration v38', () => {
  test('clears legacy subagents expansion from version 37 while keeping other sections', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    const originalExpanded = { subagents: true, telemetry: false };
    const input = {
      workStatusExpandedSections: originalExpanded,
    };
    const migrated = migratedSchema.parse(migrate(input, 37));

    expect(migrated.workStatusExpandedSections).toEqual({ telemetry: false });
    expect(originalExpanded.subagents).toBe(true);
  });

  test('preserves manual subagents expansion saved at version 38', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    const migrated = migratedSchema.parse(
      migrate({ workStatusExpandedSections: { subagents: true, tasks: false } }, 38),
    );

    expect(migrated.workStatusExpandedSections).toEqual({ subagents: true, tasks: false });
  });
});
