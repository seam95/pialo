export type ComposerRecordingStatus = 'recording' | 'uploading' | 'failed';

export type ComposerRecordingSurface = 'composer' | 'field';

export interface ComposerRecordingSnapshot {
    surface: ComposerRecordingSurface;
    status: ComposerRecordingStatus;
    duration: number;
    partialTranscript: string;
    error: string | null;
    confirm: () => void;
    cancel: () => void;
    retry: () => void;
}

type Listener = () => void;

let active: ComposerRecordingSnapshot | null = null;
const listeners = new Set<Listener>();

export function publishComposerRecording(snapshot: ComposerRecordingSnapshot | null): void {
    active = snapshot;
    for (const listener of listeners) {
        listener();
    }
}

export function readComposerRecording(): ComposerRecordingSnapshot | null {
    return active;
}

export function subscribeComposerRecording(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
