import React from 'react';
import { PialoVisualSettings } from './PialoVisualSettings';
import { KeyboardShortcutsSettings } from './KeyboardShortcutsSettings';
import { VoiceSettings } from './VoiceSettings';
import { GeneralSettingsPage } from './GeneralSettingsPage';
import { ChatAndSessionsPage } from './ChatAndSessionsPage';
import { RemoteAccessPage } from './RemoteAccessPage';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { useI18n, type I18nKey } from '@/lib/i18n';
import type { PialoSection } from './types';

interface PialoSettingsPageProps {
  section: PialoSection;
}

type SinglePageSection = 'visual' | 'shortcuts' | 'voice';

const PAGE_TITLE_KEYS = {
  visual: 'settings.page.appearance.title',
  shortcuts: 'settings.page.shortcuts.title',
  voice: 'settings.page.voice.title',
} as const satisfies Record<SinglePageSection, I18nKey>;

const APPEARANCE_VISIBLE_SETTINGS = [
  'theme',
  'windowTransparency',
  'pwaInstallName',
  'pwaOrientation',
  'mobileKeyboardMode',
  'uiFontSize',
  'fontSize',
  'codeFontSize',
  'spacing',
  'chatLineHeight',
  'inputBarOffset',
  'animatedActivityIndicators',
] as const;

export const PialoSettingsPage: React.FC<PialoSettingsPageProps> = ({ section }) => {
  const { t } = useI18n();

  switch (section) {
    case 'general':
      return <GeneralSettingsPage />;
    case 'chat':
      return <ChatAndSessionsPage />;
    case 'remote-access':
      return <RemoteAccessPage />;
    case 'visual':
    case 'shortcuts':
    case 'voice':
      return (
        <SettingsPageLayout
          title={t(PAGE_TITLE_KEYS[section])}
          namedBySidebar
          showSaveStatus
          className="pialo-page-body"
        >
          {section === 'visual' ? <PialoVisualSettings visibleSettings={[...APPEARANCE_VISIBLE_SETTINGS]} /> : null}
          {section === 'shortcuts' ? <KeyboardShortcutsSettings /> : null}
          {section === 'voice' ? <VoiceSettings /> : null}
        </SettingsPageLayout>
      );
    default:
      return null;
  }
};
