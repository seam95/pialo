import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useAgentsMdDocument } from '@/hooks/useAgentsMdDocument';
import { isDesktopLocalOriginActive, openDesktopPath } from '@/lib/desktop';
import { getCurrentIntlLocale, useI18n } from '@/lib/i18n';

interface AgentsMdEditorProps {
  title: string;
  info: (path: string) => React.ReactNode;
  placeholder: string;
  settingsItem?: string;
  rows?: number;
}

export const AgentsMdEditor: React.FC<AgentsMdEditorProps> = ({
  title,
  info,
  placeholder,
  settingsItem,
  rows = 12,
}) => {
  const { t } = useI18n();
  const {
    prompt,
    setPrompt,
    agentsMdPath,
    fileExists,
    isLoading,
    loadError,
    onBlurCapture,
  } = useAgentsMdDocument();
  const canOpenExternally = isDesktopLocalOriginActive();
  const [expanded, setExpanded] = React.useState(false);
  const [resizedHeight, setResizedHeight] = React.useState<number | null>(null);
  const locale = getCurrentIntlLocale();
  const charCount = prompt.length;
  const approxTokens = charCount === 0 ? 0 : Math.ceil(charCount / 4);

  const handleOpenExternal = React.useCallback(async () => {
    if (!fileExists || !agentsMdPath || loadError !== null) return;
    const opened = await openDesktopPath(agentsMdPath);
    if (!opened) {
      toast.error(t('settings.behavior.agentsMd.openFailed', { path: agentsMdPath }));
    }
  }, [agentsMdPath, fileExists, loadError, t]);

  return (
    <SettingsSection
      title={title}
      info={info(agentsMdPath)}
      settingsItem={settingsItem}
      contentClassName="space-y-3"
    >
      <div onBlurCapture={onBlurCapture} className="space-y-3">
        {loadError !== null ? (
          <p role="alert" className="typography-meta text-destructive">
            {loadError}
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                dir="ltr"
                className="min-w-0 truncate font-mono typography-micro text-muted-foreground"
                title={agentsMdPath}
              >
                {agentsMdPath}
              </span>
              {!isLoading && !fileExists ? (
                <span className="shrink-0 typography-micro text-muted-foreground">
                  {t('settings.behavior.agentsMd.notCreatedYet')}
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canOpenExternally ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={isLoading || !fileExists}
                  onClick={() => void handleOpenExternal()}
                >
                  <Icon name="external-link" className="size-3.5" />
                  {t('settings.behavior.agentsMd.openInEditor')}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-pressed={expanded}
                aria-label={t('settings.behavior.agentsMd.expandHeight')}
                title={t(expanded ? 'settings.behavior.agentsMd.collapseHeight' : 'settings.behavior.agentsMd.expandHeight')}
                disabled={isLoading || loadError !== null}
                className="aria-pressed:bg-interactive-selection aria-pressed:text-interactive-selection-foreground"
                onClick={() => {
                  setResizedHeight(null);
                  setExpanded((current) => !current);
                }}
              >
                <Icon name={expanded ? 'fullscreen-exit' : 'fullscreen'} className="size-3.5" />
              </Button>
            </div>
          </div>
        )}
        <Textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={placeholder}
          rows={expanded ? Math.max(rows * 2, 24) : rows}
          resizedHeight={resizedHeight}
          onResizeHeightChange={setResizedHeight}
          disabled={isLoading || loadError !== null}
          outerClassName={expanded ? 'min-h-[360px] max-h-[80vh]' : 'min-h-[160px] max-h-[70vh]'}
          className="w-full font-mono typography-meta bg-transparent"
        />
        {loadError === null ? (
          <div className="flex justify-end">
            <span className="typography-micro tabular-nums text-muted-foreground">
              {t('settings.behavior.agentsMd.charCount', {
                chars: charCount.toLocaleString(locale),
                tokens: approxTokens.toLocaleString(locale),
              })}
            </span>
          </div>
        ) : null}
      </div>
    </SettingsSection>
  );
};
