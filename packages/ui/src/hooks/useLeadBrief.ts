import React from 'react';

import type { LeadBriefContent } from '@pialo/contracts';

import type { PiClient } from '@/lib/pi/client';
import { readLeadBrief } from '@/lib/pi/host-api';
import { z } from 'zod';

const briefContentSchema = z.object({
  text: z.string(),
  chars: z.number(),
  strands: z.array(z.string()),
});

export interface LeadBriefState {
  brief: LeadBriefContent | null;
  failed: boolean;
}

export const useLeadBrief = (client: PiClient, sessionId: string): LeadBriefState => {
  const [state, setState] = React.useState<LeadBriefState>({ brief: null, failed: false });
  const requestedSessionRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (requestedSessionRef.current === sessionId) return;
    requestedSessionRef.current = sessionId;
    let active = true;
    readLeadBrief(client, sessionId)
      .then((content) => {
        if (!active) return;
        const parsed = briefContentSchema.safeParse(content);
        setState(parsed.success ? { brief: parsed.data, failed: false } : { brief: null, failed: true });
      })
      .catch(() => {
        if (active) setState({ brief: null, failed: true });
      });
    return () => {
      active = false;
    };
  }, [client, sessionId]);

  return state;
};
