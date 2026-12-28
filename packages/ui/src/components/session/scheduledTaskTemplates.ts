import type { IconName } from '@/components/icon/icons';
import type { I18nKey } from '@/lib/i18n';

export type ScheduledTaskPreset = {
  name: string;
  prompt: string;
  schedule: {
    kind: 'daily' | 'weekly';
    times: string[];
    weekdays?: number[];
  };
  runInWorktree?: boolean;
};

export type ScheduledTaskTemplateDefinition = {
  id: 'morning-ci' | 'friday-digest' | 'dependency-audit';
  icon: IconName;
  titleKey: I18nKey;
  summaryKey: I18nKey;
  promptKey: I18nKey;
  schedule: {
    kind: 'daily' | 'weekly';
    times: string[];
    weekdays?: number[];
  };
  runInWorktree?: boolean;
};

export const SCHEDULED_TASK_TEMPLATES: readonly ScheduledTaskTemplateDefinition[] = [
  {
    id: 'morning-ci',
    icon: 'bug',
    titleKey: 'sessions.scheduledTasks.templates.morningCi.title',
    summaryKey: 'sessions.scheduledTasks.templates.morningCi.summary',
    promptKey: 'sessions.scheduledTasks.templates.morningCi.prompt',
    schedule: {
      kind: 'daily',
      times: ['09:00'],
    },
  },
  {
    id: 'friday-digest',
    icon: 'git-pull-request',
    titleKey: 'sessions.scheduledTasks.templates.fridayDigest.title',
    summaryKey: 'sessions.scheduledTasks.templates.fridayDigest.summary',
    promptKey: 'sessions.scheduledTasks.templates.fridayDigest.prompt',
    schedule: {
      kind: 'weekly',
      times: ['17:00'],
      weekdays: [5],
    },
  },
  {
    id: 'dependency-audit',
    icon: 'shield-check',
    titleKey: 'sessions.scheduledTasks.templates.dependencyAudit.title',
    summaryKey: 'sessions.scheduledTasks.templates.dependencyAudit.summary',
    promptKey: 'sessions.scheduledTasks.templates.dependencyAudit.prompt',
    schedule: {
      kind: 'weekly',
      times: ['09:30'],
      weekdays: [1],
    },
  },
];
