import React from 'react';
import { ThemeAppearancePicker } from './ThemeAppearancePicker';

import { DEFAULT_CODE_FONT_SIZE, DEFAULT_UI_FONT_SIZE, MIN_UI_FONT_SIZE, useUIStore } from '@/stores/useUIStore';
import { useSessionDisplayStore } from '@/stores/useSessionDisplayStore';
import { Button } from '@/components/ui/button';
import { NumberInput } from '@/components/ui/number-input';
import { Input } from '@/components/ui/input';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { Icon } from "@/components/icon/Icon";
import {
    isDesktopShell,
    isWebRuntime,
} from '@/lib/desktop';
import { useDeviceInfo } from '@/lib/device';
import { usePwaDetection } from '@/hooks/usePwaDetection';
import { loadDesktopSettings, reportSettingsSaveState, updateDesktopSettings } from '@/lib/persistence';
import { canSetWindowTransparency, useWindowTransparency } from '@/lib/windowTransparency';
import { setDesktopWindowTransparency } from '@/lib/desktop';
import { CODE_FONT_OPTIONS, CUSTOM_FONT_ID, DEFAULT_MONO_FONT, DEFAULT_UI_FONT, DEFAULT_UI_FONT_WEIGHT, MAX_UI_FONT_WEIGHT, MIN_UI_FONT_WEIGHT, UI_FONT_OPTIONS, type MonoFontOption, type UiFontOption } from '@/lib/fontOptions';
import { useI18n } from '@/lib/i18n';
import { useFontPreferences } from '@/hooks/useFontPreferences';
import { ChatLineHeightSetting } from './ChatLineHeightSetting';
import { normalizeMobileKeyboardMode, supportsMobileKeyboardResizeContent, type MobileKeyboardMode } from '@/lib/mobileKeyboardMode';
import {
    SettingsSection,
    SettingsTwoColumn,
    SettingsStackedField,
    SettingsFieldRow,
    SettingsCheckboxRow,
    SettingsChipGroup,
    SETTINGS_OPTION_STACK_CLASS,
    SETTINGS_SELECT_TRIGGER_CLASS,
    SETTINGS_ICON_BUTTON_CLASS,
    SETTINGS_CONTROL_CLUSTER_CLASS,
    SETTINGS_NUMBER_STEPPER_ROW_CLASS,
    SETTINGS_NUMBER_UNIT_CLASS,
    SETTINGS_NUMBER_INPUT_CLASS,
    SETTINGS_FIELDS_STACK_CLASS,
} from '@/components/sections/shared/SettingsSection';

interface Option<T extends string> {
    id: T;
    labelKey: string;
    descriptionKey?: string;
}

const DEFAULT_PWA_INSTALL_NAME = 'Pialo - AI Coding Assistant';
const PWA_ORIENTATION_OPTIONS: Option<'system' | 'portrait' | 'landscape'>[] = [
    {
        id: 'system',
        labelKey: 'settings.pialo.visual.option.pwaOrientation.system.label',
        descriptionKey: 'settings.pialo.visual.option.pwaOrientation.system.description',
    },
    {
        id: 'portrait',
        labelKey: 'settings.pialo.visual.option.pwaOrientation.portrait.label',
        descriptionKey: 'settings.pialo.visual.option.pwaOrientation.portrait.description',
    },
    {
        id: 'landscape',
        labelKey: 'settings.pialo.visual.option.pwaOrientation.landscape.label',
        descriptionKey: 'settings.pialo.visual.option.pwaOrientation.landscape.description',
    },
];

const MOBILE_KEYBOARD_MODE_OPTIONS: Option<MobileKeyboardMode>[] = [
    {
        id: 'native',
        labelKey: 'settings.pialo.visual.option.mobileKeyboardMode.native.label',
        descriptionKey: 'settings.pialo.visual.option.mobileKeyboardMode.native.description',
    },
    {
        id: 'resize-content',
        labelKey: 'settings.pialo.visual.option.mobileKeyboardMode.resizeContent.label',
        descriptionKey: 'settings.pialo.visual.option.mobileKeyboardMode.resizeContent.description',
    },
];

type PwaInstallNameWindow = Window & {
    __PIALO_SET_PWA_INSTALL_NAME__?: (value: string) => string;
    __PIALO_SET_PWA_ORIENTATION__?: (value: 'system' | 'portrait' | 'landscape') => 'system' | 'portrait' | 'landscape';
    __PIALO_UPDATE_PWA_MANIFEST__?: () => void;
};

const normalizePwaOrientation = (value: unknown): 'system' | 'portrait' | 'landscape' => {
    return value === 'portrait' || value === 'landscape' ? value : 'system';
};

type VisibleSetting = 'theme' | 'windowTransparency' | 'pwaInstallName' | 'pwaOrientation' | 'mobileKeyboardMode' | 'uiFontSize' | 'fontSize' | 'codeFontSize' | 'spacing' | 'chatLineHeight' | 'inputBarOffset' | 'animatedActivityIndicators';

interface PialoVisualSettingsProps {
    visibleSettings?: VisibleSetting[];
}

export const PialoVisualSettings: React.FC<PialoVisualSettingsProps> = ({ visibleSettings }) => {
    const { t } = useI18n();
    const tUnsafe = React.useCallback((key: string) => t(key as Parameters<typeof t>[0]), [t]);
    const { isMobile } = useDeviceInfo();
    const { browserTab } = usePwaDetection();

    const fontSize = useUIStore(state => state.fontSize);
    const setFontSize = useUIStore(state => state.setFontSize);
    const uiFontSize = useUIStore(state => state.uiFontSize);
    const setUiFontSize = useUIStore(state => state.setUiFontSize);
    const codeFontSize = useUIStore(state => state.codeFontSize);
    const setCodeFontSize = useUIStore(state => state.setCodeFontSize);
    const { uiFont, monoFont } = useFontPreferences();
    const setUiFont = useUIStore(state => state.setUiFont);
    const setMonoFont = useUIStore(state => state.setMonoFont);
    const customUiFont = useUIStore(state => state.customUiFont);
    const customMonoFont = useUIStore(state => state.customMonoFont);
    const setCustomUiFont = useUIStore(state => state.setCustomUiFont);
    const setCustomMonoFont = useUIStore(state => state.setCustomMonoFont);
    const uiFontWeight = useUIStore(state => state.uiFontWeight);
    const setUiFontWeight = useUIStore(state => state.setUiFontWeight);
    const padding = useUIStore(state => state.padding);
    const setPadding = useUIStore(state => state.setPadding);
    const inputBarOffset = useUIStore(state => state.inputBarOffset);
    const setInputBarOffset = useUIStore(state => state.setInputBarOffset);
    const mobileKeyboardMode = useUIStore(state => state.mobileKeyboardMode);
    const setMobileKeyboardMode = useUIStore(state => state.setMobileKeyboardMode);
    const animatedActivityIndicators = useSessionDisplayStore(state => state.animatedActivityIndicators);
    const setAnimatedActivityIndicators = useSessionDisplayStore(state => state.setAnimatedActivityIndicators);

    const shouldShow = (setting: VisibleSetting): boolean => {
        if (!visibleSettings) return true;
        return visibleSettings.includes(setting);
    };

    const hasThemeSettings = shouldShow('theme');
    const showWindowTransparency = shouldShow('windowTransparency') && canSetWindowTransparency();
    const windowTransparencyEnabled = useWindowTransparency();
    const handleWindowTransparencyChange = React.useCallback(async (enabled: boolean) => {
        reportSettingsSaveState('saving');
        const result = await setDesktopWindowTransparency(enabled);
        reportSettingsSaveState(result?.supported && result.enabled === enabled ? 'saved' : 'error');
    }, []);
    const hasLayoutSettings = shouldShow('uiFontSize') || shouldShow('fontSize') || shouldShow('codeFontSize') || shouldShow('spacing') || shouldShow('chatLineHeight') || (shouldShow('inputBarOffset') && isMobile);
    const showPwaInstallNameSetting = shouldShow('pwaInstallName') && isWebRuntime() && browserTab && !isDesktopShell();
    const showPwaOrientationSetting = shouldShow('pwaOrientation') && isWebRuntime() && !isDesktopShell();
    const showMobileKeyboardModeSetting = shouldShow('mobileKeyboardMode') && isWebRuntime() && !isDesktopShell() && supportsMobileKeyboardResizeContent();
    const [pwaInstallName, setPwaInstallName] = React.useState('');
    const [pwaOrientation, setPwaOrientation] = React.useState<'system' | 'portrait' | 'landscape'>('system');

    const applyPwaInstallName = React.useCallback(async (value: string) => {
        if (typeof window === 'undefined') {
            return;
        }

        const win = window as PwaInstallNameWindow;
        const normalized = value.trim().replace(/\s+/g, ' ').slice(0, 64);
        const persistedValue = normalized;

        await updateDesktopSettings({ pwaAppName: persistedValue });

        if (typeof win.__PIALO_SET_PWA_INSTALL_NAME__ === 'function') {
            const resolved = win.__PIALO_SET_PWA_INSTALL_NAME__(persistedValue);
            setPwaInstallName(resolved);
            return;
        }

        setPwaInstallName(persistedValue || DEFAULT_PWA_INSTALL_NAME);
        win.__PIALO_UPDATE_PWA_MANIFEST__?.();
    }, []);

    const applyPwaOrientation = React.useCallback(async (value: 'system' | 'portrait' | 'landscape') => {
        if (typeof window === 'undefined') {
            return;
        }

        const win = window as PwaInstallNameWindow;
        const normalized = normalizePwaOrientation(value);

        await updateDesktopSettings({ pwaOrientation: normalized });

        if (typeof win.__PIALO_SET_PWA_ORIENTATION__ === 'function') {
            const resolved = win.__PIALO_SET_PWA_ORIENTATION__(normalized);
            setPwaOrientation(resolved);
            return;
        }

        setPwaOrientation(normalized);
        win.__PIALO_UPDATE_PWA_MANIFEST__?.();
    }, []);

    React.useEffect(() => {
        if (typeof window === 'undefined' || (!showPwaInstallNameSetting && !showPwaOrientationSetting && !showMobileKeyboardModeSetting)) {
            return;
        }

        let cancelled = false;

        const loadPwaInstallName = async () => {
            try {
                const settings = await loadDesktopSettings();

                if (!settings) {
                    if (!cancelled) {
                        setPwaInstallName(DEFAULT_PWA_INSTALL_NAME);
                    }
                    return;
                }

                const raw = settings.pwaAppName ?? '';
                const normalized = raw.trim().replace(/\s+/g, ' ').slice(0, 64);
                const orientation = normalizePwaOrientation(settings.pwaOrientation);
                const nextMobileKeyboardMode = normalizeMobileKeyboardMode(settings.mobileKeyboardMode);

                if (!cancelled) {
                    if (showPwaInstallNameSetting) {
                        setPwaInstallName(normalized || DEFAULT_PWA_INSTALL_NAME);
                    }
                    if (showPwaOrientationSetting) {
                        setPwaOrientation(orientation);
                    }
                    if (showMobileKeyboardModeSetting) {
                        setMobileKeyboardMode(nextMobileKeyboardMode);
                    }
                }
            } catch {
                if (!cancelled) {
                    if (showPwaInstallNameSetting) {
                        setPwaInstallName(DEFAULT_PWA_INSTALL_NAME);
                    }
                    if (showPwaOrientationSetting) {
                        setPwaOrientation('system');
                    }
                    if (showMobileKeyboardModeSetting) {
                        setMobileKeyboardMode('native');
                    }
                }
            }
        };

        void loadPwaInstallName();

        return () => {
            cancelled = true;
        };
    }, [setMobileKeyboardMode, showMobileKeyboardModeSetting, showPwaInstallNameSetting, showPwaOrientationSetting]);

    return (
        <>
                {hasThemeSettings && (
                    <ThemeAppearancePicker />
                )}
                {showWindowTransparency && (
                    <SettingsSection
                        title={t('settings.pialo.visual.section.window')}
                        settingsItem="appearance.window"
                        contentClassName={SETTINGS_OPTION_STACK_CLASS}
                    >
                        <SettingsCheckboxRow
                            checked={windowTransparencyEnabled}
                            onChange={(value) => { void handleWindowTransparencyChange(value); }}
                            label={t('settings.pialo.visual.field.windowTransparency')}
                            settingsItem="appearance.window-transparency"
                        />
                    </SettingsSection>
                )}
                {hasLayoutSettings && (
                    <SettingsSection title={t('settings.pialo.visual.section.densityAndType')} contentClassName={SETTINGS_FIELDS_STACK_CLASS}>
                        {(shouldShow('fontSize') && !isMobile) || shouldShow('codeFontSize') ? (
                            <SettingsTwoColumn>
                                {shouldShow('fontSize') && !isMobile && (
                                    <SettingsStackedField
                                        label={t('settings.pialo.visual.field.interfaceFont')}
                                        description={uiFont === CUSTOM_FONT_ID ? t('settings.pialo.visual.field.customFontHint') : undefined}
                                        descriptionPlacement="after"
                                        controlClassName="w-full flex-wrap"
                                    >
                                        <Select value={uiFont} onValueChange={(value) => setUiFont(value as UiFontOption)}>
                                            <SelectTrigger aria-label={t('settings.pialo.visual.field.selectInterfaceFontAria')} className={SETTINGS_SELECT_TRIGGER_CLASS}>
                                                <SelectValue>{uiFont === CUSTOM_FONT_ID ? t('settings.pialo.visual.field.customFont') : UI_FONT_OPTIONS.find((option) => option.id === uiFont)?.label}</SelectValue>
                                            </SelectTrigger>
                                            <SelectContent>
                                                {UI_FONT_OPTIONS.map((option) => (
                                                    <SelectItem key={option.id} value={option.id} disabled={false}>
                                                        <span style={{ fontFamily: option.stack }}>{option.label}</span>
                                                    </SelectItem>
                                                ))}
                                                <SelectItem value={CUSTOM_FONT_ID}>{t('settings.pialo.visual.field.customFont')}</SelectItem>
                                            </SelectContent>
                                        </Select>
                                        <Button size="sm"
                                            type="button"
                                            variant="ghost"
                                            onClick={() => setUiFont(DEFAULT_UI_FONT)}
                                            disabled={uiFont === DEFAULT_UI_FONT}
                                            className={SETTINGS_ICON_BUTTON_CLASS}
                                            aria-label={t('settings.pialo.visual.actions.resetInterfaceFontAria')}
                                            title={t('settings.common.actions.reset')}
                                        >
                                            <Icon name="restart" className="h-3.5 w-3.5" />
                                        </Button>
                                        {uiFont === CUSTOM_FONT_ID ? (
                                            <Input
                                                value={customUiFont}
                                                onChange={(event) => setCustomUiFont(event.target.value)}
                                                placeholder={t('settings.pialo.visual.field.customFontPlaceholder')}
                                                aria-label={t('settings.pialo.visual.field.customFontAria')}
                                                spellCheck={false}
                                                autoComplete="off"
                                                className="h-8 basis-full rounded-md px-3"
                                            />
                                        ) : null}
                                    </SettingsStackedField>
                                )}
                                {shouldShow('codeFontSize') && (
                                    <SettingsStackedField
                                        label={t('settings.pialo.visual.field.codeFont')}
                                        description={monoFont === CUSTOM_FONT_ID ? t('settings.pialo.visual.field.customFontHint') : undefined}
                                        descriptionPlacement="after"
                                        controlClassName="w-full flex-wrap"
                                    >
                                        <Select value={monoFont} onValueChange={(value) => setMonoFont(value as MonoFontOption)}>
                                            <SelectTrigger aria-label={t('settings.pialo.visual.field.selectCodeFontAria')} className={SETTINGS_SELECT_TRIGGER_CLASS}>
                                                <SelectValue>{monoFont === CUSTOM_FONT_ID ? t('settings.pialo.visual.field.customFont') : CODE_FONT_OPTIONS.find((option) => option.id === monoFont)?.label}</SelectValue>
                                            </SelectTrigger>
                                            <SelectContent>
                                                {CODE_FONT_OPTIONS.map((option) => (
                                                    <SelectItem key={option.id} value={option.id} disabled={false}>
                                                        <span style={{ fontFamily: option.stack }}>{option.label}</span>
                                                    </SelectItem>
                                                ))}
                                                <SelectItem value={CUSTOM_FONT_ID}>{t('settings.pialo.visual.field.customFont')}</SelectItem>
                                            </SelectContent>
                                        </Select>
                                        <Button size="sm"
                                            type="button"
                                            variant="ghost"
                                            onClick={() => setMonoFont(DEFAULT_MONO_FONT)}
                                            disabled={monoFont === DEFAULT_MONO_FONT}
                                            className={SETTINGS_ICON_BUTTON_CLASS}
                                            aria-label={t('settings.pialo.visual.actions.resetCodeFontAria')}
                                            title={t('settings.common.actions.reset')}
                                        >
                                            <Icon name="restart" className="h-3.5 w-3.5" />
                                        </Button>
                                        {monoFont === CUSTOM_FONT_ID ? (
                                            <Input
                                                value={customMonoFont}
                                                onChange={(event) => setCustomMonoFont(event.target.value)}
                                                placeholder={t('settings.pialo.visual.field.customFontPlaceholder')}
                                                aria-label={t('settings.pialo.visual.field.customFontAria')}
                                                spellCheck={false}
                                                autoComplete="off"
                                                className="h-8 basis-full rounded-md px-3"
                                            />
                                        ) : null}
                                    </SettingsStackedField>
                                )}
                            </SettingsTwoColumn>
                        ) : null}

                        {(shouldShow('uiFontSize') && !isMobile) || shouldShow('codeFontSize') || shouldShow('spacing') || shouldShow('chatLineHeight') || (shouldShow('inputBarOffset') && isMobile) ? (
                            <SettingsTwoColumn>
                                {shouldShow('uiFontSize') && !isMobile && (
                                    <SettingsStackedField
                                        label={t('settings.pialo.visual.field.uiFontSize')}
                                        settingsItem="appearance.ui-font-size"
                                        controlClassName="w-full"
                                    >
                                        <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
                                            <NumberInput
                                                value={uiFontSize}
                                                onValueChange={setUiFontSize}
                                                min={MIN_UI_FONT_SIZE}
                                                step={1}
                                                className={SETTINGS_NUMBER_INPUT_CLASS}
                                                aria-label={t('settings.pialo.visual.field.uiFontSizeAria')}
                                            />
                                            <span className={SETTINGS_NUMBER_UNIT_CLASS}>px</span>
                                            <Button size="sm"
                                                type="button"
                                                variant="ghost"
                                                onClick={() => setUiFontSize(DEFAULT_UI_FONT_SIZE)}
                                                disabled={uiFontSize === DEFAULT_UI_FONT_SIZE}
                                                className={SETTINGS_ICON_BUTTON_CLASS}
                                                aria-label={t('settings.pialo.visual.actions.resetUiFontSizeAria')}
                                                title={t('settings.common.actions.reset')}
                                            >
                                                <Icon name="restart" className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    </SettingsStackedField>
                                )}
                                {shouldShow('codeFontSize') && (
                                    <SettingsStackedField
                                        label={t('settings.pialo.visual.field.codeFontSize')}
                                        info={t('settings.pialo.visual.field.codeFontSizeInfo')}
                                        settingsItem="appearance.code-font-size"
                                        controlClassName="w-full"
                                    >
                                        <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
                                            <NumberInput
                                                value={codeFontSize}
                                                onValueChange={setCodeFontSize}
                                                min={9}
                                                max={52}
                                                step={1}
                                                className={SETTINGS_NUMBER_INPUT_CLASS}
                                            />
                                            <span className={SETTINGS_NUMBER_UNIT_CLASS}>px</span>
                                            <Button size="sm"
                                                type="button"
                                                variant="ghost"
                                                onClick={() => setCodeFontSize(DEFAULT_CODE_FONT_SIZE)}
                                                disabled={codeFontSize === DEFAULT_CODE_FONT_SIZE}
                                                className={SETTINGS_ICON_BUTTON_CLASS}
                                                aria-label={t('settings.pialo.visual.actions.resetCodeFontSizeAria')}
                                                title={t('settings.common.actions.reset')}
                                            >
                                                <Icon name="restart" className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    </SettingsStackedField>
                                )}
                                {shouldShow('spacing') && (
                                    <SettingsStackedField
                                        label={t('settings.pialo.visual.field.spacingDensity')}
                                        settingsItem="appearance.spacing-density"
                                        controlClassName="w-full"
                                    >
                                        <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
                                            <NumberInput
                                                value={padding}
                                                onValueChange={setPadding}
                                                min={50}
                                                max={200}
                                                step={5}
                                                className={SETTINGS_NUMBER_INPUT_CLASS}
                                            />
                                            <span className={SETTINGS_NUMBER_UNIT_CLASS}>%</span>
                                            <Button size="sm"
                                                type="button"
                                                variant="ghost"
                                                onClick={() => setPadding(100)}
                                                disabled={padding === 100}
                                                className={SETTINGS_ICON_BUTTON_CLASS}
                                                aria-label={t('settings.pialo.visual.actions.resetSpacingAria')}
                                                title={t('settings.common.actions.reset')}
                                            >
                                                <Icon name="restart" className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    </SettingsStackedField>
                                )}
                                {shouldShow('chatLineHeight') && <ChatLineHeightSetting />}
                                {shouldShow('inputBarOffset') && isMobile && (
                                    <SettingsStackedField
                                        label={t('settings.pialo.visual.field.inputBarOffset')}
                                        info={t('settings.pialo.visual.field.inputBarOffsetTooltip')}
                                        settingsItem="appearance.input-bar-offset"
                                        controlClassName="w-full"
                                    >
                                        <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
                                            <NumberInput
                                                value={inputBarOffset}
                                                onValueChange={setInputBarOffset}
                                                min={0}
                                                max={100}
                                                step={5}
                                                className={SETTINGS_NUMBER_INPUT_CLASS}
                                            />
                                            <span className={SETTINGS_NUMBER_UNIT_CLASS}>px</span>
                                            <Button size="sm"
                                                type="button"
                                                variant="ghost"
                                                onClick={() => setInputBarOffset(0)}
                                                disabled={inputBarOffset === 0}
                                                className={SETTINGS_ICON_BUTTON_CLASS}
                                                aria-label={t('settings.pialo.visual.actions.resetInputBarOffsetAria')}
                                                title={t('settings.common.actions.reset')}
                                            >
                                                <Icon name="restart" className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    </SettingsStackedField>
                                )}
                            </SettingsTwoColumn>
                        ) : null}
                        {shouldShow('fontSize') && !isMobile ? (
                            <SettingsTwoColumn>
                                {shouldShow('fontSize') && !isMobile && (
                                    <SettingsStackedField
                                        label={t('settings.pialo.visual.field.interfaceFontSize')}
                                        settingsItem="appearance.interface-font-size"
                                        controlClassName="w-full"
                                    >
                                        <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
                                            <NumberInput
                                                value={fontSize}
                                                onValueChange={setFontSize}
                                                min={50}
                                                max={200}
                                                step={5}
                                                className={SETTINGS_NUMBER_INPUT_CLASS}
                                                aria-label={t('settings.pialo.visual.field.fontSizePercentageAria')}
                                            />
                                            <span className={SETTINGS_NUMBER_UNIT_CLASS}>%</span>
                                            <Button size="sm"
                                                type="button"
                                                variant="ghost"
                                                onClick={() => setFontSize(100)}
                                                disabled={fontSize === 100}
                                                className={SETTINGS_ICON_BUTTON_CLASS}
                                                aria-label={t('settings.pialo.visual.actions.resetFontSizeAria')}
                                                title={t('settings.common.actions.reset')}
                                            >
                                                <Icon name="restart" className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    </SettingsStackedField>
                                )}
                                {shouldShow('fontSize') && !isMobile && (
                                    <SettingsStackedField
                                        label={t('settings.pialo.visual.field.interfaceFontWeight')}
                                        info={t('settings.pialo.visual.field.interfaceFontWeightInfo')}
                                        settingsItem="appearance.interface-font-weight"
                                        controlClassName="w-full"
                                    >
                                        <div className={SETTINGS_NUMBER_STEPPER_ROW_CLASS}>
                                            <NumberInput
                                                value={uiFontWeight}
                                                onValueChange={setUiFontWeight}
                                                min={MIN_UI_FONT_WEIGHT}
                                                max={MAX_UI_FONT_WEIGHT}
                                                step={1}
                                                deferExternalValueWhileFocused
                                                className={SETTINGS_NUMBER_INPUT_CLASS}
                                                aria-label={t('settings.pialo.visual.field.interfaceFontWeight')}
                                            />
                                            <Button size="sm"
                                                type="button"
                                                variant="ghost"
                                                onClick={() => setUiFontWeight(DEFAULT_UI_FONT_WEIGHT)}
                                                disabled={uiFontWeight === DEFAULT_UI_FONT_WEIGHT}
                                                className={SETTINGS_ICON_BUTTON_CLASS}
                                                aria-label={t('settings.pialo.visual.actions.resetInterfaceFontWeightAria')}
                                                title={t('settings.common.actions.reset')}
                                            >
                                                <Icon name="restart" className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    </SettingsStackedField>
                                )}
                            </SettingsTwoColumn>
                        ) : null}
                    </SettingsSection>
                )}

                {shouldShow('animatedActivityIndicators') && (
                    <SettingsSection
                        title={t('settings.pialo.visual.section.sessionActivity')}
                        settingsItem="appearance.session-activity"
                        contentClassName={SETTINGS_OPTION_STACK_CLASS}
                    >
                        <SettingsCheckboxRow
                            checked={animatedActivityIndicators}
                            onChange={setAnimatedActivityIndicators}
                            label={t('settings.pialo.visual.field.animatedActivityIndicators')}
                            ariaLabel={t('settings.pialo.visual.field.animatedActivityIndicatorsAria')}
                            info={t('settings.pialo.visual.field.animatedActivityIndicatorsInfo')}
                            settingsItem="appearance.animated-activity-indicators"
                        />
                    </SettingsSection>
                )}

                {(showPwaInstallNameSetting || showPwaOrientationSetting || showMobileKeyboardModeSetting) && (
                    <SettingsSection title={t('settings.pialo.visual.section.appInstall')} contentClassName={SETTINGS_FIELDS_STACK_CLASS}>

                    {showPwaInstallNameSetting && (
                        <SettingsFieldRow
                            label={t('settings.pialo.visual.field.installAppName')}
                            info={t('settings.pialo.visual.field.installAppNameHint')}
                            settingsItem="appearance.pwa-install-name"
                            alignEnd={false}
                            controlClassName={SETTINGS_CONTROL_CLUSTER_CLASS}
                        >
                            <Input
                                value={pwaInstallName}
                                onChange={(event) => {
                                    setPwaInstallName(event.target.value);
                                }}
                                onBlur={() => {
                                    void applyPwaInstallName(pwaInstallName);
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                        event.preventDefault();
                                        void applyPwaInstallName(pwaInstallName);
                                    }
                                }}
                                className="min-w-0 flex-1"
                                maxLength={64}
                                aria-label={t('settings.pialo.visual.field.pwaInstallAppNameAria')}
                            />
                            <Button size="sm"
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                    setPwaInstallName(DEFAULT_PWA_INSTALL_NAME);
                                    void applyPwaInstallName('');
                                }}
                                className={SETTINGS_ICON_BUTTON_CLASS}
                                aria-label={t('settings.pialo.visual.actions.resetInstallAppNameAria')}
                                title={t('settings.common.actions.reset')}
                            >
                                <Icon name="restart" className="h-3.5 w-3.5" />
                            </Button>
                        </SettingsFieldRow>
                    )}

                    {showPwaOrientationSetting && (
                        <SettingsFieldRow
                            label={t('settings.pialo.visual.field.installOrientation')}
                            description={t('settings.pialo.visual.field.installOrientationHint')}
                            settingsItem="appearance.pwa-orientation"
                            alignEnd={false}
                            controlClassName={SETTINGS_CONTROL_CLUSTER_CLASS}
                        >
                            <SettingsChipGroup
                                value={pwaOrientation}
                                aria-label={t('settings.pialo.visual.field.pwaInstallOrientationAria')}
                                options={PWA_ORIENTATION_OPTIONS.map((option) => ({ value: option.id, label: tUnsafe(option.labelKey) }))}
                                onChange={(value) => {
                                    setPwaOrientation(value);
                                    void applyPwaOrientation(value);
                                }}
                            />
                            <Button size="sm"
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                    setPwaOrientation('system');
                                    void applyPwaOrientation('system');
                                }}
                                disabled={pwaOrientation === 'system'}
                                className={SETTINGS_ICON_BUTTON_CLASS}
                                aria-label={t('settings.pialo.visual.actions.resetInstallOrientationAria')}
                                title={t('settings.common.actions.reset')}
                            >
                                <Icon name="restart" className="h-3.5 w-3.5" />
                            </Button>
                        </SettingsFieldRow>
                    )}

                    {showMobileKeyboardModeSetting && (
                        <SettingsFieldRow
                            label={t('settings.pialo.visual.field.mobileKeyboardMode')}
                            info={t('settings.pialo.visual.field.mobileKeyboardModeHint')}
                            settingsItem="appearance.mobile-keyboard-mode"
                            alignEnd={false}
                            controlClassName={SETTINGS_CONTROL_CLUSTER_CLASS}
                        >
                            <SettingsChipGroup
                                value={mobileKeyboardMode}
                                aria-label={t('settings.pialo.visual.field.mobileKeyboardModeAria')}
                                options={MOBILE_KEYBOARD_MODE_OPTIONS.map((option) => ({ value: option.id, label: tUnsafe(option.labelKey) }))}
                                onChange={(value) => {
                                    setMobileKeyboardMode(value);
                                    void updateDesktopSettings({ mobileKeyboardMode: value });
                                }}
                            />
                            <Button size="sm"
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                    setMobileKeyboardMode('native');
                                    void updateDesktopSettings({ mobileKeyboardMode: 'native' });
                                }}
                                disabled={mobileKeyboardMode === 'native'}
                                className={SETTINGS_ICON_BUTTON_CLASS}
                                aria-label={t('settings.pialo.visual.actions.resetMobileKeyboardModeAria')}
                                title={t('settings.common.actions.reset')}
                            >
                                <Icon name="restart" className="h-3.5 w-3.5" />
                            </Button>
                        </SettingsFieldRow>
                    )}
                    </SettingsSection>
                )}
        </>
    );
};
