import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { toast } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { SettingsSection } from '@/components/sections/shared/SettingsSection';
import { useAgentsMdDocument } from '@/hooks/useAgentsMdDocument';
import { isDesktopLocalOriginActive, openDesktopPath } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';

interface AgentsMdEditorProps {
  directory?: string | null;
  title: string;
  info: (path: string) => React.ReactNode;
  placeholder: string;
  settingsItem?: string;
  rows?: number;
}

export const AgentsMdEditor: React.FC<AgentsMdEditorProps> = ({
  directory = null,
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
  } = useAgentsMdDocument(directory);
  const canOpenExternally = isDesktopLocalOriginActive();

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
          </div>
        )}
        <Textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={placeholder}
          rows={rows}
          disabled={isLoading || loadError !== null}
          outerClassName="min-h-[160px] max-h-[70vh]"
          className="w-full font-mono typography-meta bg-transparent"
        />
      </div>
    </SettingsSection>
  );
};
