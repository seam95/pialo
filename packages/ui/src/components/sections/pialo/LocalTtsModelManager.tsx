import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/icon/Icon';
import { Spinner } from '@/components/ui/spinner';
import {
    SettingsCheckboxRow,
    SettingsChipGroup,
    SettingsFieldRow,
    SettingsGroupTitle,
    SETTINGS_HELPER_CLASS,
    SETTINGS_ICON_BUTTON_CLASS,
} from '@/components/sections/shared/SettingsSection';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { LocalTtsModelState } from './localVoiceOptions';
import type { LocalTtsModelRequestOptions, SpeechModelDownloadSource } from '@/hooks/useLocalTtsModels';

const VOICE_TEXT_INPUT_CLASS = 'tr-surface-elevated tr-raised tr-field w-full min-w-0 h-8 rounded-md bg-surface-elevated px-3 typography-ui-label text-foreground placeholder:text-muted-foreground focus:outline-none';

function modelDisplayName(model: LocalTtsModelState): string {
    if (model.id === 'kokoro-en-v0_19') return 'Kokoro 0.19';
    if (model.id === 'kokoro-multi-lang-v1_1') return 'Kokoro 1.1';
    return model.description ?? model.id;
}

interface LocalTtsModelRowProps {
    model: LocalTtsModelState;
    languages: string[];
    requestingId: string | null;
    downloadSource: SpeechModelDownloadSource;
    request: (modelId: string, method: 'POST' | 'DELETE', options?: LocalTtsModelRequestOptions) => Promise<void>;
}

const LocalTtsModelRow: React.FC<LocalTtsModelRowProps> = ({
    model,
    languages,
    requestingId,
    downloadSource,
    request,
}) => {
    const { t, locale } = useI18n();
    const [expanded, setExpanded] = useState(false);
    const [confirmingLicense, setConfirmingLicense] = useState(false);
    const [accepted, setAccepted] = useState(false);
    const name = modelDisplayName(model);
    const size = model.downloadBytes
        ? new Intl.NumberFormat(locale, {
            style: 'unit',
            unit: 'megabyte',
            maximumFractionDigits: 0,
        }).format(model.downloadBytes / 1e6)
        : null;
    const downloadLabel = t('settings.voice.page.stt.modelDownload');
    const removeLabel = t('settings.voice.page.stt.modelDelete');
    const needsLicense = Boolean(model.licenseId) && !model.licenseAccepted && !model.installed && !model.downloading;
    const showLicenseConsent = needsLicense && confirmingLicense;
    const hasDetails = languages.length > 0;
    const summary = languages.length <= 2
        ? languages.join(', ')
        : t('settings.voice.page.localTts.languagesCount', { count: languages.length });

    return (
        <div>
            <div className="flex items-center gap-2">
                {hasDetails ? (
                    <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={name}
                        className="flex min-h-8 min-w-0 flex-1 items-center gap-2 text-start"
                        onClick={() => setExpanded((prev) => !prev)}
                    >
                        <Icon
                            name={expanded ? 'arrow-down-s' : 'arrow-right-s'}
                            className="size-3.5 shrink-0 text-muted-foreground rtl:rotate-180"
                        />
                        <span className="typography-ui-label truncate text-foreground">{name}</span>
                        {summary && (
                            <span className="typography-meta hidden truncate text-muted-foreground @xl:inline">
                                {summary}
                            </span>
                        )}
                        {size && (
                            <span className="typography-meta ms-auto shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
                                {size}
                            </span>
                        )}
                    </button>
                ) : (
                    <div className="flex min-h-8 min-w-0 flex-1 items-center gap-2">
                        <span className="size-3.5 shrink-0" />
                        <span className="typography-ui-label truncate text-foreground">{name}</span>
                        {size && (
                            <span className="typography-meta ms-auto shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
                                {size}
                            </span>
                        )}
                    </div>
                )}
                {model.downloading ? (
                    <span className="typography-meta flex shrink-0 items-center gap-1 tabular-nums text-muted-foreground">
                        <Spinner className="h-4 w-4" />
                        {model.downloadProgress !== null ? `${model.downloadProgress}%` : ''}
                    </span>
                ) : (
                    <Button
                        variant="ghost"
                        size="sm"
                        className={SETTINGS_ICON_BUTTON_CLASS}
                        disabled={requestingId !== null || (showLicenseConsent && !accepted)}
                        title={model.installed ? removeLabel : downloadLabel}
                        aria-label={`${model.installed ? removeLabel : downloadLabel}: ${name}`}
                        onClick={() => {
                            if (model.installed) {
                                void request(model.id, 'DELETE');
                                return;
                            }
                            if (needsLicense && !confirmingLicense) {
                                setConfirmingLicense(true);
                                return;
                            }
                            void request(model.id, 'POST', {
                                source: downloadSource,
                                acceptedLicense: model.licenseId && (accepted || model.licenseAccepted) ? model.licenseId : undefined,
                            });
                            setConfirmingLicense(false);
                            setAccepted(false);
                        }}
                    >
                        <Icon name={model.installed ? 'delete-bin' : 'download'} className="h-4 w-4" />
                    </Button>
                )}
            </div>
            {expanded && hasDetails && (
                <div className={cn(SETTINGS_HELPER_CLASS, 'pb-2 ps-[1.375rem] pt-1')}>
                    <span className="text-foreground">{t('settings.voice.page.localTts.languagesLabel')}:</span>{' '}
                    {languages.join(', ')}
                </div>
            )}
            {model.downloadError && (
                <p role="alert" className="typography-meta break-words text-[var(--status-error)]">
                    {model.downloadError}
                </p>
            )}
            {showLicenseConsent && (
                <SettingsCheckboxRow
                    checked={accepted}
                    onChange={setAccepted}
                    label={t('settings.voice.page.localTts.acceptLicense')}
                    ariaLabel={t('settings.voice.page.localTts.acceptLicense')}
                    footer={model.licenseUrl ? (
                        <a
                            className="text-[var(--primary-text)] hover:underline"
                            target="_blank"
                            rel="noopener noreferrer"
                            href={model.licenseUrl}
                        >
                            {model.licenseId ?? 'OpenRAIL-M'}
                        </a>
                    ) : undefined}
                />
            )}
        </div>
    );
};

export interface LocalTtsModelManagerProps {
    models: LocalTtsModelState[];
    requestingId: string | null;
    downloadSource: SpeechModelDownloadSource;
    setDownloadSource: (source: SpeechModelDownloadSource) => void;
    errorMessage: string | null;
    request: (modelId: string, method: 'POST' | 'DELETE', options?: LocalTtsModelRequestOptions) => Promise<void>;
}

export const LocalTtsModelManager: React.FC<LocalTtsModelManagerProps> = ({
    models,
    requestingId,
    downloadSource,
    setDownloadSource,
    errorMessage,
    request,
}) => {
    const { t, locale } = useI18n();
    const [filter, setFilter] = useState('');
    const inputRef = React.useRef<HTMLInputElement>(null);

    if (models.length === 0) {
        return null;
    }

    const display = new Intl.DisplayNames([locale], { type: 'language' });
    const query = filter.trim().toLocaleLowerCase(locale);
    const rows = models.map((model) => ({
        model,
        languages: (model.languages ?? [])
            .filter((code) => /^[a-z]{2,3}$/.test(code))
            .map((code) => display.of(code) ?? code),
    })).filter(({ model, languages }) => (
        !query || [model.id, modelDisplayName(model), model.description, ...languages, ...(model.languages ?? []), ...(model.speakers ?? [])]
            .some((value) => value?.toLocaleLowerCase(locale).includes(query))
    ));

    return (
        <div className="space-y-3" data-settings-item="voice.local-tts-models">
            <SettingsFieldRow
                label={t('settings.voice.page.localTts.downloadSource')}
                info={t('settings.voice.page.localTts.downloadSourceInfo')}
            >
                <SettingsChipGroup
                    value={downloadSource}
                    onChange={setDownloadSource}
                    aria-label={t('settings.voice.page.localTts.downloadSource')}
                    options={[
                        { value: 'huggingface', label: t('settings.voice.page.localTts.downloadSource.huggingface') },
                        { value: 'modelscope', label: t('settings.voice.page.localTts.downloadSource.modelscope') },
                    ]}
                />
            </SettingsFieldRow>
            <div className="relative">
                <input
                    ref={inputRef}
                    type="text"
                    role="searchbox"
                    spellCheck={false}
                    className={cn(VOICE_TEXT_INPUT_CLASS, 'pe-9')}
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Escape' && filter) {
                            event.stopPropagation();
                            setFilter('');
                        }
                    }}
                    placeholder={t('settings.voice.page.localTts.filterPlaceholder')}
                    aria-label={t('settings.voice.page.localTts.filterPlaceholder')}
                />
                {filter && (
                    <button
                        type="button"
                        aria-label={t('settings.view.search.clear')}
                        className="absolute inset-e-1 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-interactive-hover hover:text-foreground"
                        onClick={() => {
                            setFilter('');
                            inputRef.current?.focus();
                        }}
                    >
                        <Icon name="close" className="size-3.5" />
                    </button>
                )}
            </div>
            {errorMessage && (
                <p role="alert" className="typography-meta break-words text-[var(--status-error)]">
                    {errorMessage}
                </p>
            )}
            {[true, false].map((installed) => {
                const group = rows.filter((row) => row.model.installed === installed);
                if (group.length === 0) return null;
                return (
                    <div key={String(installed)}>
                        <SettingsGroupTitle>
                            {installed
                                ? t('settings.voice.page.localTts.installed')
                                : t('settings.voice.page.localTts.availableToDownload')}
                        </SettingsGroupTitle>
                        {group.map((row) => (
                            <LocalTtsModelRow
                                key={row.model.id}
                                model={row.model}
                                languages={row.languages}
                                requestingId={requestingId}
                                downloadSource={downloadSource}
                                request={request}
                            />
                        ))}
                    </div>
                );
            })}
            {query && rows.length === 0 && (
                <p className={SETTINGS_HELPER_CLASS}>{t('settings.voice.page.localTts.filterNoMatch')}</p>
            )}
        </div>
    );
};
