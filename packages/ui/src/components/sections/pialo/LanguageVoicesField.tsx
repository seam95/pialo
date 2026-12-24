import React, { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    SettingsControlGroup,
    SettingsFieldRow,
    SETTINGS_HELPER_CLASS,
    SETTINGS_ICON_BUTTON_CLASS,
    SETTINGS_SELECT_ROW_TRIGGER_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { saveLanguageVoice, useLanguageVoices } from '@/lib/voice/languageVoices';
import {
    LANGUAGE_PREVIEW_SAMPLES,
    localTtsVoiceKey,
    type LocalTtsModelState,
    type LocalTtsVoiceOption,
} from './localVoiceOptions';

interface LanguageVoicesFieldProps {
    provider: 'local' | 'say';
    models: LocalTtsModelState[];
    voices: LocalTtsVoiceOption[];
    sayVoices: Array<{ name: string; locale: string }>;
    previewLocal: (voice: LocalTtsVoiceOption, language: string, sample: string) => void;
    previewSay: (voice: string, language: string, sample: string) => void;
    playingLanguage: string | null;
}

function getLanguageDisplayName(locale: string, code: string): string {
    try {
        const display = new Intl.DisplayNames([locale], { type: 'language' });
        return display.of(code) ?? code;
    } catch {
        return code;
    }
}

export const LanguageVoicesField: React.FC<LanguageVoicesFieldProps> = ({
    provider,
    models,
    voices,
    sayVoices,
    previewLocal,
    previewSay,
    playingLanguage,
}) => {
    const { t, locale } = useI18n();
    const [adding, setAdding] = useState<string | null>(null);
    const saved = useLanguageVoices((state) => state[provider]);

    const supportedByModel = useMemo(
        () => new Map(models.map((model) => [model.id, model.languages])),
        [models],
    );

    const choicesFor = (code: string): Array<LocalTtsVoiceOption | string> => {
        if (provider === 'local') {
            return voices.filter((voice) => (
                voice.language
                    ? voice.language === code
                    : supportedByModel.get(voice.modelId)?.includes(code) === true
            ));
        }
        return sayVoices
            .filter((voice) => voice.locale.toLowerCase().split(/[-_]/)[0] === code)
            .map((voice) => voice.name);
    };

    const availableCodes = Array.from(LANGUAGE_PREVIEW_SAMPLES.keys())
        .filter((code) => choicesFor(code).length > 0 && !saved.some((entry) => entry.language === code))
        .sort((a, b) => getLanguageDisplayName(locale, a).localeCompare(getLanguageDisplayName(locale, b), locale));

    const rows = saved.map((entry) => entry.language);
    if (adding && availableCodes.includes(adding)) {
        rows.push(adding);
    }
    rows.sort((a, b) => getLanguageDisplayName(locale, a).localeCompare(getLanguageDisplayName(locale, b), locale));

    const optionValue = (option: LocalTtsVoiceOption | string) => (
        typeof option === 'string' ? option : localTtsVoiceKey(option.modelId, option.speakerId)
    );
    const optionLabel = (option: LocalTtsVoiceOption | string) => (
        typeof option === 'string' ? option : option.label
    );

    if (rows.length === 0 && availableCodes.length === 0) {
        return null;
    }

    return (
        <SettingsControlGroup
            title={t('settings.voice.page.byLanguage')}
            info={t('settings.voice.page.byLanguageInfo')}
        >
            {rows.map((code) => {
                const name = getLanguageDisplayName(locale, code);
                const pref = saved.find((entry) => entry.language === code);
                const options = choicesFor(code);
                const current = options.find((option) => {
                    if (!pref) return false;
                    if (typeof option === 'string') {
                        return 'voice' in pref && pref.voice === option;
                    }
                    return 'model' in pref && pref.model === option.modelId && pref.speakerId === option.speakerId;
                });
                const sample = LANGUAGE_PREVIEW_SAMPLES.get(code) ?? '';
                const isPlaying = playingLanguage === code;
                const removeLabel = `${t('settings.sourceControl.actions.remove')}: ${name}`;
                const previewLabel = `${t('settings.voice.page.actions.preview')}: ${name}`;

                return (
                    <SettingsFieldRow key={code} label={name} settingsItem={`voice.language.${code}`}>
                        {options.length > 0 ? (
                            <Select
                                value={current ? optionValue(current) : ''}
                                onValueChange={(value) => {
                                    const picked = options.find((item) => optionValue(item) === value);
                                    if (!picked) return;
                                    if (typeof picked === 'string') {
                                        saveLanguageVoice('say', code, picked);
                                    } else {
                                        saveLanguageVoice('local', code, {
                                            modelId: picked.modelId,
                                            speakerId: picked.speakerId,
                                        });
                                    }
                                    setAdding(null);
                                }}
                            >
                                <SelectTrigger className={SETTINGS_SELECT_ROW_TRIGGER_CLASS} aria-label={name}>
                                    <SelectValue placeholder={t('settings.voice.page.field.selectVoicePlaceholder')}>
                                        {() => (current ? optionLabel(current) : t('settings.voice.page.field.selectVoicePlaceholder'))}
                                    </SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                    {options.map((option) => (
                                        <SelectItem key={optionValue(option)} value={optionValue(option)}>
                                            {optionLabel(option)}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        ) : (
                            <span className={SETTINGS_HELPER_CLASS}>
                                {t('settings.voice.page.stt.modelNotInstalled')}
                            </span>
                        )}
                        {current && (
                            <Button
                                variant="ghost"
                                size="sm"
                                className={SETTINGS_ICON_BUTTON_CLASS}
                                aria-label={previewLabel}
                                title={previewLabel}
                                onClick={() => {
                                    if (typeof current === 'string') {
                                        previewSay(current, code, sample);
                                    } else {
                                        previewLocal(current, code, sample);
                                    }
                                }}
                            >
                                <Icon name={isPlaying ? 'stop' : 'play'} className="h-3.5 w-3.5" />
                            </Button>
                        )}
                        <Button
                            variant="ghost"
                            size="sm"
                            className={SETTINGS_ICON_BUTTON_CLASS}
                            aria-label={removeLabel}
                            title={removeLabel}
                            onClick={() => {
                                saveLanguageVoice(provider, code);
                                setAdding(null);
                            }}
                        >
                            <Icon name="close" className="h-3.5 w-3.5" />
                        </Button>
                    </SettingsFieldRow>
                );
            })}
            {rows.length > 0 && (
                <SettingsFieldRow label={t('settings.voice.page.otherLanguages')}>
                    <span className={SETTINGS_HELPER_CLASS}>{t('settings.voice.page.field.auto')}</span>
                </SettingsFieldRow>
            )}
            {availableCodes.length > 0 && (!adding || !availableCodes.includes(adding)) && (
                <SettingsFieldRow label={t('settings.voice.page.addLanguage')}>
                    <Select
                        value=""
                        onValueChange={(value) => {
                            if (availableCodes.includes(value)) {
                                setAdding(value);
                            }
                        }}
                    >
                        <SelectTrigger
                            className={SETTINGS_SELECT_ROW_TRIGGER_CLASS}
                            aria-label={t('settings.voice.page.addLanguage')}
                        >
                            <SelectValue placeholder={t('settings.voice.page.field.selectLanguagePlaceholder')} />
                        </SelectTrigger>
                        <SelectContent>
                            {availableCodes.map((code) => (
                                <SelectItem key={code} value={code}>
                                    {getLanguageDisplayName(locale, code)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </SettingsFieldRow>
            )}
        </SettingsControlGroup>
    );
};
