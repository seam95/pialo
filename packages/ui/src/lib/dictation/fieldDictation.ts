export interface FieldDictationSink {
    insert: (text: string) => void;
}

const sinks = new Map<string, FieldDictationSink>();
const pending = new Map<string, string>();

export function registerFieldDictation(fieldKey: string, sink: FieldDictationSink): () => void {
    sinks.set(fieldKey, sink);
    const buffered = pending.get(fieldKey);
    if (buffered !== undefined) {
        pending.delete(fieldKey);
        sink.insert(buffered);
    }
    return () => {
        if (sinks.get(fieldKey) === sink) {
            sinks.delete(fieldKey);
        }
    };
}

export function finishFieldDictation(fieldKey: string, text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed) {
        return false;
    }
    const sink = sinks.get(fieldKey);
    if (!sink) {
        pending.set(fieldKey, trimmed);
        return false;
    }
    sink.insert(trimmed);
    return true;
}

export function readPendingFieldDictation(fieldKey: string): string | null {
    return pending.get(fieldKey) ?? null;
}
