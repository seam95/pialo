import type { BackgroundCommandOutputPage } from '@pialo/contracts';

export type StreamPhase = 'streaming' | 'cooldown' | 'completed';

export type DiffViewMode = 'side-by-side' | 'unified';

export interface BackgroundLogPopupState {
    sessionId: string;
    commandId: string;
    initialOutput: string;
    initialPage: BackgroundCommandOutputPage;
}

export type PopupImageSource = {
    url: string;
    blob?: Blob;
    mimeType?: string;
    filename?: string;
    size?: number;
    load?: (signal?: AbortSignal) => Promise<Blob>;
    protected?: boolean;
};

export interface ToolPopupContent {
    open: boolean;
    title: string;
    content: string;
    language?: string;
    isDiff?: boolean;
    diffHunks?: Array<Record<string, unknown>>;
    metadata?: Record<string, unknown>;
    backgroundLog?: BackgroundLogPopupState;
    image?: PopupImageSource & {
        gallery?: PopupImageSource[];
        index?: number;
    };
    mermaid?: {
        url: string;
        mimeType?: string;
        filename?: string;
        source?: string;
    };
    document?: {
        url: string;
        filename: string;
        size?: number;
    };
}
