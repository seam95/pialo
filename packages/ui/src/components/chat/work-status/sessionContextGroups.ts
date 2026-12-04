import React from 'react';
import type { Message } from '@/lib/pi/model';

import type { SkillCatalogEntry } from '@/stores/piCatalog';
import { useDirectorySync } from '@/sync/sync-context';
import type { State } from '@/sync/types';
import { sameLoadedSkills, selectLoadedSkills, type LoadedSkill } from './loadedSkills';

const EMPTY_MESSAGES: readonly Message[] = [];
const EMPTY_LOADED_SKILLS: readonly LoadedSkill[] = [];

export const useLoadedSkills = (
  sessionId: string | null,
  directory: string | null,
  installed: readonly SkillCatalogEntry[],
): readonly LoadedSkill[] => {
  const lastRef = React.useRef<readonly LoadedSkill[]>(EMPTY_LOADED_SKILLS);
  const selector = React.useCallback((state: State): readonly LoadedSkill[] => {
    if (!sessionId) {
      lastRef.current = EMPTY_LOADED_SKILLS;
      return EMPTY_LOADED_SKILLS;
    }
    const messages = state.message[sessionId] ?? EMPTY_MESSAGES;
    const next = selectLoadedSkills(messages, state.part, installed, directory);
    if (sameLoadedSkills(lastRef.current, next)) return lastRef.current;
    lastRef.current = next;
    return next;
  }, [directory, installed, sessionId]);

  return useDirectorySync(selector, directory ?? undefined);
};
