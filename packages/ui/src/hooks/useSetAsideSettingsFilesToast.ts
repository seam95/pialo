import * as React from 'react';
import { toast } from 'sonner';

import { formatMessage, useI18nStore } from '@/lib/i18n';
import {
  getSetAsideSettingsFilesVersion,
  subscribeSetAsideSettingsFiles,
  takeSetAsideSettingsFiles,
} from '@/lib/settings/setAsideSettingsFiles';

export const useSetAsideSettingsFilesToast = (): void => {
  const dictionary = useI18nStore((state) => state.dictionary);
  const version = React.useSyncExternalStore(
    subscribeSetAsideSettingsFiles,
    getSetAsideSettingsFilesVersion,
    getSetAsideSettingsFilesVersion,
  );

  React.useEffect(() => {
    if (version === 0) return;
    const files = takeSetAsideSettingsFiles();
    if (files.length === 0) return;
    toast.warning(formatMessage(dictionary, files.length === 1
      ? 'settings.files.reset.title'
      : 'settings.files.reset.titleMany'), {
      description: formatMessage(dictionary, 'settings.files.reset.description', { files: files.join(', ') }),
    });
  }, [dictionary, version]);
};
