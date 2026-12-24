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

    const originalExpanded = { subagents: true, tasks: false };
    const input = {
      workStatusExpandedSections: originalExpanded,
    };
    const migrated = migratedSchema.parse(migrate(input, 37));

    expect(migrated.workStatusExpandedSections).toEqual({ tasks: false });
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

describe('UI store persistence migration v42', () => {
  test('clears legacy telemetry expansion from version 41 while keeping other sections', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    const originalExpanded = { telemetry: true, subagents: true, tasks: false };
    const migrated = migratedSchema.parse(
      migrate({ workStatusExpandedSections: originalExpanded }, 41),
    );

    expect(migrated.workStatusExpandedSections).toEqual({ subagents: true, tasks: false });
    expect(originalExpanded.telemetry).toBe(true);
  });

  test('preserves manual telemetry expansion saved at version 42', () => {
    const options = createUIStorePersistOptions();
    const migrate = options.migrate;
    if (!migrate) throw new Error('Missing migrate function');

    const migrated = migratedSchema.parse(
      migrate({ workStatusExpandedSections: { telemetry: true, tasks: false } }, 42),
    );

    expect(migrated.workStatusExpandedSections).toEqual({ telemetry: true, tasks: false });
  });
});
