import type { BackgroundCommandLogIssue } from '@pialo/contracts';
import type { useI18n } from '@/lib/i18n';

export function formatBackgroundLogIssue(
  t: ReturnType<typeof useI18n>['t'],
  issue: BackgroundCommandLogIssue,
  retainedEndLine: number | undefined,
): string {
  const line = retainedEndLine ?? 0;
  switch (issue) {
    case 'memory_limit':
      return t('chat.toolPart.background.issue.memory_limit');
    case 'command_limit':
      return t('chat.toolPart.background.issue.command_limit', { line });
    case 'session_limit':
      return t('chat.toolPart.background.issue.session_limit', { line });
    case 'write_failed':
      return t('chat.toolPart.background.issue.write_failed', { line });
    case 'expired':
      return t('chat.toolPart.background.issue.expired');
    case 'pipe_timeout':
      return t('chat.toolPart.background.issue.pipe_timeout');
  }
}
