import React from 'react';
import { Icon } from '@/components/icon/Icon';
import { useI18n } from '@/lib/i18n';
import { formatDirectoryName } from '@/lib/utils';

export const SessionFolderMissingRow: React.FC<{ sessionId: string; directory: string }> = React.memo(({ directory }) => {
    const { t } = useI18n();
    return (
        <div role="group" className="flex tr-composer-row min-w-0 items-center gap-2 border-b border-edge ps-3 pe-1.5">
            <Icon name="alert" className="size-3.5 shrink-0 text-status-warning" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate typography-meta text-muted-foreground" title={directory}>
                {t('chat.folderMissing.text', { name: formatDirectoryName(directory) })}
            </span>
        </div>
    );
});
SessionFolderMissingRow.displayName = 'SessionFolderMissingRow';
