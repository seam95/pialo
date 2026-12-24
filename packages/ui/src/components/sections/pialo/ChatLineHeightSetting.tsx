import React from 'react';
import { useUIStore } from '@/stores/useUIStore';
import { Button } from '@/components/ui/button';
import { NumberInput } from '@/components/ui/number-input';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { DEFAULT_CHAT_LINE_HEIGHT, MAX_CHAT_LINE_HEIGHT, MIN_CHAT_LINE_HEIGHT } from '@/lib/typography';
import {
    SettingsStackedField,
    SETTINGS_ICON_BUTTON_CLASS,
    SETTINGS_NUMBER_INPUT_CLASS,
    SETTINGS_NUMBER_STEPPER_ROW_CLASS,
    SETTINGS_NUMBER_UNIT_CLASS,
} from '@/components/sections/shared/SettingsSection';

export const ChatLineHeightSetting: React.FC = () => {
    const { t } = useI18n();
    const chatLineHeight = useUIStore((state) => state.chatLineHeight);
    const setChatLineHeight = useUIStore((state) => state.setChatLineHeight);

    return (
        <SettingsStackedField
            label={t('settings.pialo.visual.field.chatLineHeight')}
            settingsItem="appearance.chat-line-height"
            controlClassName="w-full"
        >
            <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
                <NumberInput
                    value={chatLineHeight}
                    onValueChange={setChatLineHeight}
                    deferExternalValueWhileFocused
                    min={MIN_CHAT_LINE_HEIGHT}
                    max={MAX_CHAT_LINE_HEIGHT}
                    step={5}
                    className={SETTINGS_NUMBER_INPUT_CLASS}
                    aria-label={t('settings.pialo.visual.field.chatLineHeightPercentageAria')}
                />
                <span className={SETTINGS_NUMBER_UNIT_CLASS}>%</span>
                <Button
                    size="sm"
                    type="button"
                    variant="ghost"
                    onClick={() => setChatLineHeight(DEFAULT_CHAT_LINE_HEIGHT)}
                    disabled={chatLineHeight === DEFAULT_CHAT_LINE_HEIGHT}
                    className={SETTINGS_ICON_BUTTON_CLASS}
                    aria-label={t('settings.pialo.visual.actions.resetChatLineHeightAria')}
                    title={t('settings.common.actions.reset')}
                >
                    <Icon name="restart" className="h-3.5 w-3.5" />
                </Button>
            </div>
        </SettingsStackedField>
    );
};
