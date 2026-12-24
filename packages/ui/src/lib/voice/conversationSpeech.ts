import type { Part } from '@/lib/pi/model';
import type { LatestReplyRecord } from '@/lib/messages/latestReply';

export interface SpokenUpdate {
    message: string;
    key: string;
    text: string;
    final?: boolean;
}

const MAX_CONSUMED_KEYS = 512;

export function extractSpokenMarkdown(text: string): string {
    return text.replace(/```[\s\S]*?(?:```|$)/g, '').trim();
}

export class ConversationSpeech {
    private tail?: string;
    private chat?: boolean;
    private readonly consumed = new Set<string>();

    private mark(key: string) {
        this.consumed.add(key);
        if (this.consumed.size > MAX_CONSUMED_KEYS) {
            const oldest = this.consumed.values().next().value;
            if (oldest !== undefined) {
                this.consumed.delete(oldest);
            }
        }
    }

    observe(history: readonly LatestReplyRecord[], chat: boolean, prompt?: string): { changed: boolean; updates: SpokenUpdate[] } {
        const changed = this.chat !== undefined && this.chat !== chat;
        let start = history.length;
        if (this.chat !== undefined && !changed) {
            while (start > 0 && history[start - 1]?.info.id !== this.tail) {
                start -= 1;
            }
            if (start > 0) {
                start -= 1;
            } else if (this.tail) {
                start = history.length;
            }
        }
        if (!changed && prompt && start === history.length) {
            const index = history.findIndex((record) => record.info.id === prompt);
            if (index >= 0) start = index + 1;
        }
        const updates: SpokenUpdate[] = [];
        this.chat = chat;
        this.tail = history.at(-1)?.info.id;
        if (start === history.length && history.length > 0) {
            const last = history[history.length - 1];
            if (last) {
                this.collect(last, last.parts, false);
            }
        }
        for (let i = start; i < history.length; i += 1) {
            const record = history[i];
            if (record) {
                updates.push(...this.collect(record, record.parts, true));
            }
        }
        return { changed, updates };
    }

    stream(record: LatestReplyRecord, parts: readonly Part[]): SpokenUpdate[] {
        return this.tail === record.info.id ? this.collect(record, parts, true) : [];
    }

    private collect({ info }: LatestReplyRecord, parts: readonly Part[], emit: boolean): SpokenUpdate[] {
        if (info.role !== 'assistant' || info.error || info.finish === 'error') {
            return [];
        }
        const finished = Boolean(info.time.completed) && (info.finish === 'stop' || info.finish === 'tool-calls');
        const texts: string[] = [];
        let lastKey = '';
        for (const part of parts) {
            if (part.type !== 'text') continue;
            if (!finished && part.time?.end === undefined) continue;
            if (!part.text.trim() || this.consumed.has(part.id)) continue;
            this.mark(part.id);
            const spoken = extractSpokenMarkdown(part.text);
            if (spoken) {
                texts.push(spoken);
            }
            lastKey = part.id;
        }
        if (!emit || texts.length === 0) return [];
        const final = finished && info.finish === 'stop';
        return [{
            message: info.id,
            key: final ? info.id : lastKey,
            text: texts.join('\n\n'),
            final,
        }];
    }
}
