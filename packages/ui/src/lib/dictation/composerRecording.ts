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
let activeOwner: symbol | undefined;
const listeners = new Set<Listener>();

export function publishComposerRecording(snapshot: ComposerRecordingSnapshot | null, owner?: symbol): void {
    if (snapshot === null) {
        if (owner !== undefined && activeOwner !== owner) {
            return;
        }
        active = null;
        activeOwner = undefined;
    } else {
        active = snapshot;
        activeOwner = owner;
    }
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
