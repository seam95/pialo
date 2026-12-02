import React from 'react';

import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { useI18n } from '@/lib/i18n';
import { ChatSettings } from './ChatSettings';
import { SessionRetentionSettings } from './SessionRetentionSettings';

export const ChatAndSessionsPage: React.FC = () => {
  const { t } = useI18n();

  return (
    <SettingsPageLayout
      title={t('settings.page.chat.title')}
      namedBySidebar
      showSaveStatus
      className="pialo-page-body"
    >
      <ChatSettings />
      <SessionRetentionSettings />
    </SettingsPageLayout>
  );
};
