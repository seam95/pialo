import { create } from 'zustand';
import { useInputStore, type SyntheticContextPart } from '@/sync/input-store';
import { getChatDraftIdentityKey, type ChatDraftIdentity } from '@/lib/chatDraftPersistence';

type HeldQueuedSend = {
    synthetic: SyntheticContextPart[];
};

type HeldQueuedSendStore = {
    held: Record<string, HeldQueuedSend>;
    hold: (draftKey: string, send: HeldQueuedSend) => void;
    take: (draftKey: string) => HeldQueuedSend | null;
};

export const useHeldQueuedSendStore = create<HeldQueuedSendStore>((set, get) => ({
    held: {},
    hold: (draftKey, send) => {
        if (send.synthetic.length === 0) return;
        set((state) => {
            const earlier = state.held[draftKey];
            const merged: HeldQueuedSend = earlier
                ? { synthetic: [...earlier.synthetic, ...send.synthetic] }
                : send;
            return { held: { ...state.held, [draftKey]: merged } };
        });
    },
    take: (draftKey) => {
        const send = get().held[draftKey];
        if (!send) return null;
        set((state) => {
            const held = { ...state.held };
            delete held[draftKey];
            return { held };
        });
        return send;
    },
}));

export const applyHeldQueuedSend = (send: HeldQueuedSend, mailboxTarget: string | null): void => {
    if (send.synthetic.length === 0) return;
    const input = useInputStore.getState();
    input.setPendingSyntheticParts([...(input.getPendingSyntheticParts(mailboxTarget) ?? []), ...send.synthetic], mailboxTarget);
};

export const holdForDraft = (draft: ChatDraftIdentity | null, send: HeldQueuedSend): void => {
    if (draft) useHeldQueuedSendStore.getState().hold(getChatDraftIdentityKey(draft), send);
};

export const readPendingPartsForSend = (
    mailboxTarget: string | null,
    draftKey: string | null,
): SyntheticContextPart[] => {
    const inSlot = useInputStore.getState().getPendingSyntheticParts(mailboxTarget) ?? [];
    const held = draftKey ? useHeldQueuedSendStore.getState().held[draftKey]?.synthetic ?? [] : [];
    return held.length === 0 ? inSlot : [...inSlot, ...held.filter((part) => !inSlot.includes(part))];
};

export const takeOwnPendingParts = (
    snapshot: readonly SyntheticContextPart[],
    fromSlot: readonly SyntheticContextPart[] | null,
    draftKey: string | null,
): SyntheticContextPart[] => {
    const store = useHeldQueuedSendStore.getState();
    const held = draftKey ? store.held[draftKey] : undefined;
    if (draftKey && held?.synthetic.some((part) => snapshot.includes(part))) {
        store.take(draftKey);
        store.hold(draftKey, { synthetic: held.synthetic.filter((part) => !snapshot.includes(part)) });
    }
    return snapshot.filter((part) => fromSlot?.includes(part) || held?.synthetic.includes(part));
};
