import React from 'react';

import {
  SettingsSection,
  SettingsFieldRow,
  SettingsCheckboxRow,
  SettingsChipGroup,
  SettingsControlGroup,
  SettingsRadioGroup,
  SettingsRadioOption,
  SETTINGS_OPTION_STACK_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { useDeviceInfo } from '@/lib/device';
import { useI18n, type I18nKey } from '@/lib/i18n';
import { updateDesktopSettings } from '@/lib/persistence';
import { SelectionQuickRepliesField } from './SelectionQuickRepliesField';
import { useUIStore, type ActivityRenderMode, type ChatWidth, type LargeTextPasteBehavior } from '@/stores/useUIStore';

type ChipOption<T extends string> = { id: T; labelKey: I18nKey };

const ACTIVITY_RENDER_MODE_OPTIONS: ChipOption<ActivityRenderMode>[] = [
  { id: 'compact', labelKey: 'settings.pialo.visual.option.activityRenderMode.compact.label' },
  { id: 'standard', labelKey: 'settings.pialo.visual.option.activityRenderMode.standard.label' },
  { id: 'detailed', labelKey: 'settings.pialo.visual.option.activityRenderMode.detailed.label' },
];

const CHAT_WIDTH_OPTIONS: ChipOption<ChatWidth>[] = [
  { id: 'default', labelKey: 'settings.pialo.visual.option.chatWidth.default.label' },
  { id: 'wider', labelKey: 'settings.pialo.visual.option.chatWidth.wider.label' },
  { id: 'full', labelKey: 'settings.pialo.visual.option.chatWidth.full.label' },
];

const QUESTIONS_PLACEMENT_OPTIONS: ChipOption<'popup' | 'chat'>[] = [
  { id: 'popup', labelKey: 'settings.pialo.visual.option.questionsPlacement.popup.label' },
  { id: 'chat', labelKey: 'settings.pialo.visual.option.questionsPlacement.chat.label' },
];

const LARGE_TEXT_PASTE_BEHAVIOR_OPTIONS: ChipOption<LargeTextPasteBehavior>[] = [
  { id: 'ask', labelKey: 'settings.pialo.visual.option.largeTextPaste.ask.label' },
  { id: 'attach', labelKey: 'settings.pialo.visual.option.largeTextPaste.attach.label' },
  { id: 'inline', labelKey: 'settings.pialo.visual.option.largeTextPaste.inline.label' },
  { id: 'inline-double-paste', labelKey: 'settings.pialo.visual.option.largeTextPaste.inlineDoublePaste.label' },
];

const useChipOptions = <T extends string>(options: ChipOption<T>[]) => {
  const { t } = useI18n();
  return React.useMemo(() => options.map((option) => ({ value: option.id, label: t(option.labelKey) })), [options, t]);
};

export const ChatSettings: React.FC = () => {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const activityRenderMode = useUIStore((state) => state.activityRenderMode);
  const setActivityRenderMode = useUIStore((state) => state.setActivityRenderMode);
  const showReasoningTraces = useUIStore((state) => state.showReasoningTraces);
  const setShowReasoningTraces = useUIStore((state) => state.setShowReasoningTraces);
  const expandReasoningWhileStreaming = useUIStore((state) => state.expandReasoningWhileStreaming);
  const setExpandReasoningWhileStreaming = useUIStore((state) => state.setExpandReasoningWhileStreaming);
  const chatWidth = useUIStore((state) => state.chatWidth);
  const setChatWidth = useUIStore((state) => state.setChatWidth);
  const stickyUserHeader = useUIStore((state) => state.stickyUserHeader);
  const setStickyUserHeader = useUIStore((state) => state.setStickyUserHeader);
  const copyMessagesAsPlainText = useUIStore((state) => state.copyMessagesAsPlainText);
  const setCopyMessagesAsPlainText = useUIStore((state) => state.setCopyMessagesAsPlainText);

  const enterToSend = useUIStore((state) => state.enterToSend);
  const setEnterToSend = useUIStore((state) => state.setEnterToSend);
  const enterToSendConfigured = useUIStore((state) => state.enterToSendConfigured);
  const setEnterToSendConfigured = useUIStore((state) => state.setEnterToSendConfigured);
  const mobileReturnKeySends = useUIStore((state) => state.mobileReturnKeySends);
  const setMobileReturnKeySends = useUIStore((state) => state.setMobileReturnKeySends);
  const questionsInChat = useUIStore((state) => state.questionsInChat);
  const setQuestionsInChat = useUIStore((state) => state.setQuestionsInChat);
  const largeTextPasteBehavior = useUIStore((state) => state.largeTextPasteBehavior);
  const setLargeTextPasteBehavior = useUIStore((state) => state.setLargeTextPasteBehavior);
  const attachmentSaveMode = useUIStore((state) => state.attachmentSaveMode);
  const setAttachmentSaveMode = useUIStore((state) => state.setAttachmentSaveMode);
  const inputSpellcheckEnabled = useUIStore((state) => state.inputSpellcheckEnabled);
  const setInputSpellcheckEnabled = useUIStore((state) => state.setInputSpellcheckEnabled);

  const activityOptions = useChipOptions(ACTIVITY_RENDER_MODE_OPTIONS);
  const chatWidthOptions = useChipOptions(CHAT_WIDTH_OPTIONS);
  const questionsPlacementOptions = useChipOptions(QUESTIONS_PLACEMENT_OPTIONS);
  const enterSendSelected = enterToSendConfigured ? enterToSend : !isMobile;

  const handleActivityRenderModeChange = (mode: ActivityRenderMode) => {
    setActivityRenderMode(mode);
    void updateDesktopSettings({ activityRenderMode: mode, chatRenderMode: 'live' });
  };

  const handleEnterToSendChange = (enabled: boolean) => {
    setEnterToSend(enabled);
    setEnterToSendConfigured(true);
    void updateDesktopSettings({ enterToSend: enabled, enterToSendConfigured: true });
  };

  const handleMobileReturnKeySendsChange = (enabled: boolean) => {
    setMobileReturnKeySends(enabled);
    void updateDesktopSettings({ mobileReturnKeySends: enabled });
  };

  return (
    <>
      <SettingsSection
        title={t('settings.layout.chat.tab.messages')}
        settingsItem="chat.message-appearance"
        contentClassName="space-y-4"
      >
        <div>
          <SettingsFieldRow
            label={t('settings.pialo.visual.section.activityDefault')}
            info={t('settings.pialo.visual.field.activityDefaultInfo')}
            settingsItem="chat.activity-default"
          >
            <SettingsChipGroup
              value={activityRenderMode}
              options={activityOptions}
              onChange={handleActivityRenderModeChange}
              aria-label={t('settings.pialo.visual.section.activityDefaultAria')}
            />
          </SettingsFieldRow>
          <SettingsFieldRow
            label={t('settings.pialo.visual.field.chatWidth')}
            info={t('settings.pialo.visual.field.chatWidthInfo')}
            settingsItem="chat.width"
          >
            <SettingsChipGroup
              value={chatWidth}
              options={chatWidthOptions}
              onChange={setChatWidth}
              aria-label={t('settings.pialo.visual.field.chatWidth')}
            />
          </SettingsFieldRow>
        </div>
        <div className={SETTINGS_OPTION_STACK_CLASS}>
          <SettingsCheckboxRow
            checked={showReasoningTraces}
            onChange={setShowReasoningTraces}
            label={t('settings.pialo.visual.field.showReasoningTraces')}
            ariaLabel={t('settings.pialo.visual.field.showReasoningTracesAria')}
            settingsItem="chat.reasoning-traces"
          />
          {showReasoningTraces ? (
            <SettingsCheckboxRow
              checked={expandReasoningWhileStreaming}
              onChange={setExpandReasoningWhileStreaming}
              label={t('settings.pialo.visual.field.expandReasoningWhileStreaming')}
              ariaLabel={t('settings.pialo.visual.field.expandReasoningWhileStreamingAria')}
              info={t('settings.pialo.visual.field.expandReasoningWhileStreamingInfo')}
              settingsItem="chat.expand-reasoning-streaming"
              className="ps-6"
            />
          ) : null}
          <SettingsCheckboxRow
            checked={stickyUserHeader}
            onChange={(enabled) => {
              setStickyUserHeader(enabled);
              void updateDesktopSettings({ stickyUserHeader: enabled });
            }}
            label={t('settings.pialo.visual.field.stickyUserHeader')}
            ariaLabel={t('settings.pialo.visual.field.stickyUserHeaderAria')}
            settingsItem="chat.sticky-user-header"
          />
          <SettingsCheckboxRow
            checked={copyMessagesAsPlainText}
            onChange={setCopyMessagesAsPlainText}
            label={t('settings.pialo.visual.field.copyMessagesAsPlainText')}
            ariaLabel={t('settings.pialo.visual.field.copyMessagesAsPlainTextAria')}
            info={t('settings.pialo.visual.field.copyMessagesAsPlainTextInfo')}
            settingsItem="chat.copy-plain-text"
          />
        </div>
      </SettingsSection>

      <SettingsSection
        title={t('settings.layout.chat.tab.composer')}
        settingsItem="chat.composer"
        contentClassName="space-y-5"
      >
        <SelectionQuickRepliesField />
        <div>
          {isMobile ? null : (
            <SettingsFieldRow
              label={t('settings.pialo.visual.field.enterToSend')}
              info={t('settings.pialo.visual.field.enterToSendHint')}
              settingsItem="chat.enter-to-send"
            >
              <SettingsChipGroup
                value={enterSendSelected ? 'enter' : 'modifier'}
                options={[
                  { value: 'enter', label: t('settings.pialo.visual.option.enterToSend.enter.label') },
                  { value: 'modifier', label: t('settings.pialo.visual.option.enterToSend.modifier.label') },
                ]}
                onChange={(value) => handleEnterToSendChange(value === 'enter')}
                aria-label={t('settings.pialo.visual.field.enterToSend')}
              />
            </SettingsFieldRow>
          )}
          <SettingsFieldRow
            label={t('settings.pialo.visual.field.questionsPlacement')}
            info={t('settings.pialo.visual.field.questionsPlacementInfo')}
            settingsItem="chat.questions-placement"
          >
            <SettingsChipGroup
              value={questionsInChat ? 'chat' : 'popup'}
              options={questionsPlacementOptions}
              onChange={(value) => setQuestionsInChat(value === 'chat')}
              aria-label={t('settings.pialo.visual.field.questionsPlacement')}
            />
          </SettingsFieldRow>
        </div>
        <SettingsControlGroup
          title={t('settings.pialo.visual.field.largeTextPaste')}
          info={t('settings.pialo.visual.field.largeTextPasteHint')}
          settingsItem="chat.large-text-paste"
        >
          <SettingsRadioGroup aria-label={t('settings.pialo.visual.field.largeTextPasteAria')}>
            {LARGE_TEXT_PASTE_BEHAVIOR_OPTIONS.map((option) => (
              <SettingsRadioOption
                key={option.id}
                selected={largeTextPasteBehavior === option.id}
                onSelect={() => setLargeTextPasteBehavior(option.id)}
                label={t(option.labelKey)}
                ariaLabel={t('settings.pialo.visual.field.largeTextPasteOptionAria', { option: t(option.labelKey) })}
              />
            ))}
          </SettingsRadioGroup>
        </SettingsControlGroup>
        <SettingsControlGroup
          title={t('settings.pialo.visual.field.attachmentSaveMode')}
          info={t('settings.pialo.visual.field.savePastedImagesAsFilesInfo')}
          settingsItem="chat.attachment-save-mode"
        >
          <SettingsRadioGroup aria-label={t('settings.pialo.visual.field.attachmentSaveMode')}>
            {(['none', 'pasted-images', 'all'] as const).map((mode) => (
              <SettingsRadioOption
                key={mode}
                selected={attachmentSaveMode === mode}
                onSelect={() => setAttachmentSaveMode(mode)}
                label={t(`settings.pialo.visual.field.attachmentSaveMode.${mode}`)}
                description={mode === 'all' ? t('settings.pialo.visual.field.saveAllAttachmentsAsFilesInfo') : undefined}
              />
            ))}
          </SettingsRadioGroup>
        </SettingsControlGroup>
        <div className={SETTINGS_OPTION_STACK_CLASS}>
          {isMobile ? (
            <SettingsCheckboxRow
              checked={mobileReturnKeySends}
              onChange={handleMobileReturnKeySendsChange}
              label={t('settings.pialo.visual.field.mobileReturnKeySends')}
              ariaLabel={t('settings.pialo.visual.field.mobileReturnKeySendsAria')}
              info={t('settings.pialo.visual.field.mobileReturnKeySendsHint')}
              settingsItem="chat.mobile-return-key-sends"
            />
          ) : null}
          {isMobile ? null : (
            <SettingsCheckboxRow
              checked={inputSpellcheckEnabled}
              onChange={(enabled) => {
                setInputSpellcheckEnabled(enabled);
                void updateDesktopSettings({ inputSpellcheckEnabled: enabled });
              }}
              label={t('settings.pialo.visual.field.enableSpellcheckInTextInputs')}
              ariaLabel={t('settings.pialo.visual.field.enableSpellcheckInTextInputsAria')}
              settingsItem="chat.spellcheck"
            />
          )}
        </div>
      </SettingsSection>
    </>
  );
};
