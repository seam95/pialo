import React from 'react';

import { DictationStatusControls } from './DictationStatusControls';

export const FieldDictationHost: React.FC = () => (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
        <DictationStatusControls
            surface="field"
            className="pointer-events-auto flex w-full max-w-md items-center gap-2 rounded-2xl border border-edge bg-[var(--surface-background)] px-4 py-2 typography-ui-label text-muted-foreground shadow-lg"
        />
    </div>
);
