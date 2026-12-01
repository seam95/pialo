import React from 'react';
import { useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import {
    readComposerRecording,
    subscribeComposerRecording,
    type ComposerRecordingSnapshot,
} from '@/lib/dictation/composerRecording';

const formatDuration = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
};

const statusLabel = (snapshot: ComposerRecordingSnapshot, t: ReturnType<typeof useI18n>['t']): string => {
    if (snapshot.status === 'uploading') return t('chat.dictation.processing');
    if (snapshot.status === 'failed') return t('chat.dictation.failed');
    return t('chat.dictation.listening');
};

export const DictationStatusControls: React.FC<{
    className?: string;
    surface?: ComposerRecordingSnapshot['surface'];
}> = ({ className, surface }) => {
    const { t } = useI18n();
    const snapshot = useSyncExternalStore(
        subscribeComposerRecording,
        readComposerRecording,
        readComposerRecording,
    );

    if (!snapshot || (surface !== undefined && snapshot.surface !== surface)) {
        return null;
    }

    const label = statusLabel(snapshot, t);
    return (
        <div
            className={className}
            data-dictation-status-controls="true"
            role="status"
            aria-label={t('chat.dictation.overlayAria')}
        >
            <span className="min-w-0 flex-1 truncate">
                {label}
                {snapshot.status === 'recording' ? ` ${formatDuration(snapshot.duration)}` : ''}
            </span>
            {snapshot.status === 'failed' ? (
                <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0"
                    onClick={snapshot.retry}
                >
                    {t('chat.dictation.retry')}
                </Button>
            ) : (
                <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0"
                    disabled={snapshot.status === 'uploading'}
                    onClick={snapshot.confirm}
                >
                    {t('chat.dictation.insert')}
                </Button>
            )}
            <Button
                variant="ghost"
                size="sm"
                className="shrink-0 text-[var(--status-error)] hover:text-[var(--status-error)]"
                onClick={snapshot.cancel}
                aria-label={t('chat.dictation.cancel')}
            >
                {t('chat.dictation.discard')}
            </Button>
        </div>
    );
};
