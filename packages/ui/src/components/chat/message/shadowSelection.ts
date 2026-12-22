// external: https://developer.mozilla.org/en-US/docs/Web/API/Selection/getRangeAt Shadow selections can expose host ranges; use the widget range for geometry.

import { trimSelectionValue } from './selectionMarkdown';

interface ShadowSelection {
    readonly isCollapsed: boolean;
    readonly rangeCount: number;
    toString(): string;
    getRangeAt(index: number): Range;
}

type ShadowRootWithSelection = ShadowRoot & { getSelection?: () => ShadowSelection | null };
type SelectionWithComposed = Selection & {
    getComposedRanges?: (options: { shadowRoots: ShadowRoot[] } | ShadowRoot) => StaticRange[];
};

const isElement = (node: Node | undefined): node is Element => node?.nodeType === 1;

const readComposedRange = (selection: SelectionWithComposed, shadowRoot: ShadowRoot): StaticRange | undefined => {
    if (!selection.getComposedRanges) return undefined;
    try {
        return selection.getComposedRanges({ shadowRoots: [shadowRoot] })[0];
    } catch {
        // SAFETY: earlier WebKit releases take the ShadowRoot directly instead of an options object.
        return selection.getComposedRanges(shadowRoot)[0];
    }
};

const composedRangeInShadowRoot = (shadowRoot: ShadowRoot): Range | null => {
    // SAFETY: getComposedRanges is standardized on Selection for shadow DOM selection inspection.
    const selection = shadowRoot.ownerDocument.getSelection() as SelectionWithComposed | null;
    if (!selection || !selection.getComposedRanges) return null;
    const composed = readComposedRange(selection, shadowRoot);
    if (!composed || composed.collapsed) return null;
    if (composed.startContainer.getRootNode() !== shadowRoot || composed.endContainer.getRootNode() !== shadowRoot) return null;
    const range = shadowRoot.ownerDocument.createRange();
    range.setStart(composed.startContainer, composed.startOffset);
    range.setEnd(composed.endContainer, composed.endOffset);
    return range;
};

const selectedRangeInShadowRoot = (host: Element, text: string): Range | null => {
    // SAFETY: Chromium exposes `getSelection` on a ShadowRoot; the DOM types omit the extension.
    const shadowRoot = host.shadowRoot as ShadowRootWithSelection | null;
    if (!shadowRoot) return null;
    if (!shadowRoot.getSelection) return composedRangeInShadowRoot(shadowRoot);
    const selection = shadowRoot.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    if (trimSelectionValue(selection.toString()) !== text) return null;
    return selection.getRangeAt(0);
};

export const resolveShadowSelectionRange = (range: Range, text: string): Range | null => {
    const element = isElement(range.commonAncestorContainer)
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
    if (!element || !text) return null;

    const boundaries = [
        [range.startContainer, range.startOffset],
        [range.endContainer, range.endOffset],
    ] as const;

    for (const [container, offset] of boundaries) {
        if (container !== element) continue;
        const child = element.childNodes[offset];
        if (!isElement(child)) continue;
        const shadowRange = selectedRangeInShadowRoot(child, text);
        if (shadowRange) return shadowRange;
    }
    return null;
};
