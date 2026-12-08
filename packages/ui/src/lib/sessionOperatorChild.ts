import { z } from 'zod';

import { parseMetadata } from '@/lib/metadataParse';
import type { Metadata, PermissionRuleset, Session } from '@/lib/pi/model';

const operatorChildLinkSchema = z.object({
  pialo: z.object({ kind: z.literal('operator-child'), parentID: z.string().min(1) }),
});

const OPERATOR_CHILD_DENIED_TOOLS = new Set(['question', 'pialo_secret']);

export const operatorChildParentId = (metadata: Metadata | undefined): string | undefined => (
  parseMetadata(operatorChildLinkSchema, metadata).data?.pialo.parentID
);

export const isOperatorChildSession = (session: Session | null | undefined): boolean => (
  operatorChildParentId(session?.metadata) !== undefined
);

export const permissionsAfterTakeOver = (permissions: PermissionRuleset | undefined): PermissionRuleset => (
  (permissions ?? []).filter((rule) => !(OPERATOR_CHILD_DENIED_TOOLS.has(rule.action) && rule.resource === '*' && rule.effect === 'deny'))
);
