import type { ManagedSkillView } from '@pialo/contracts';

import type { useI18n } from '@/lib/i18n';

export const shortCommit = (commit: string): string => commit.slice(0, 7);

export const skillAnchorIcon = (skill: ManagedSkillView): 'github' | 'sparkling' | 'book-open' | 'file-text' => {
  if (skill.origin !== undefined) return 'github';
  if (skill.scope === 'builtin') return 'sparkling';
  if (skill.packageSource !== undefined) return 'book-open';
  return 'file-text';
};

export const skillStatusOf = (
  skill: ManagedSkillView,
  t: ReturnType<typeof useI18n>['t'],
) => {
  const sharedSkill = skill.scope === 'user' || skill.scope === 'builtin';
  if (sharedSkill && !skill.globalEnabled) {
    return { label: t('settings.capability.globalDisabled'), tone: 'warning' as const };
  }
  if (!skill.admitted) return { label: t('settings.skills.workbench.status.untrusted'), tone: 'warning' as const };
  if (!skill.enabled) return { label: t('settings.skills.workbench.status.disabled'), tone: 'neutral' as const };
  if (skill.shadowed) return { label: t('settings.skills.workbench.status.shadowed'), tone: 'neutral' as const };
  return { label: t('settings.skills.workbench.status.effective'), tone: 'success' as const };
};
