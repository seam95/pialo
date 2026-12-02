import React from 'react';

import { DefaultsSettings, SessionContextSettings } from '@/components/sections/pialo/DefaultsSettings';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey, subscribeRuntimeEndpointChanged } from '@/lib/runtime-switch';
import { AgentsMdEditor } from './AgentsMdEditor';
import { MessageQueueSettings } from './MessageQueueSettings';

export const BehaviorPage: React.FC = () => {
  const { t } = useI18n();
  const runtimeKey = React.useSyncExternalStore(
    subscribeRuntimeEndpointChanged,
    getRuntimeKey,
    getRuntimeKey,
  );

  return (
    <SettingsPageLayout
      title={t('settings.behavior.page.title')}
      namedBySidebar
      showSaveStatus
      className="pialo-page-body"
    >
      <DefaultsSettings key={`defaults-${runtimeKey}`} />
      <MessageQueueSettings key={`queue-${runtimeKey}`} />
      <SessionContextSettings key={`context-${runtimeKey}`} />
      <AgentsMdEditor
        key={`agents-md-${runtimeKey}`}
        title={t('settings.behavior.page.section.systemPrompt')}
        info={(path) => (
          <div className="space-y-1">
            <p className="font-medium text-foreground">
              {t('settings.behavior.page.warning.title')}
            </p>
            <p>
              {t('settings.behavior.page.warning.description', { path })}
            </p>
          </div>
        )}
        placeholder={t('settings.behavior.page.field.systemPromptPlaceholder')}
        settingsItem="behavior.system-prompt"
      />
    </SettingsPageLayout>
  );
};
