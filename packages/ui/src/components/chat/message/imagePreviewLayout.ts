type Size = { width: number; height: number };

export const STRIP_PADDING = 8;

export const thumbnailSide = (variant: 'card' | 'phone'): number => (variant === 'card' ? 56 : 48);
export const stripHeight = (variant: 'card' | 'phone'): number => thumbnailSide(variant) + STRIP_PADDING * 2;

const CARD_SHARE = 0.75;
const CARD_MIN_SIDE = 160;
const CARD_PADDING = 16;

type CardChrome = { header: number; strip: number; safeTop: number; safeBottom: number };

type CardLayout = {
  columnWidth: number;
  top: number;
  picture: Size;
  frame: Size;
};

export const cardFrameBudget = (windowHeight: number, stripHeightValue: number, safeBottom: number): number => (
  Math.max(CARD_MIN_SIDE, windowHeight - stripHeightValue - safeBottom)
);

export const getCardLayout = (natural: Size | null, viewport: Size, chrome: CardChrome, zoomed: boolean): CardLayout => {
  const budgetBottom = cardFrameBudget(viewport.height, chrome.strip, chrome.safeBottom) - CARD_PADDING;
  const budgetTop = chrome.safeTop + CARD_PADDING;
  const maxWidth = Math.round(Math.max(CARD_MIN_SIDE, viewport.width * CARD_SHARE));
  const maxHeight = Math.round(Math.max(CARD_MIN_SIDE, Math.min(viewport.height * CARD_SHARE, budgetBottom - budgetTop - chrome.header)));
  const scale = natural ? Math.min(1, maxWidth / natural.width, maxHeight / natural.height) : 1;
  const picture = natural
    ? { width: Math.max(1, Math.round(natural.width * scale)), height: Math.max(1, Math.round(natural.height * scale)) }
    : { width: maxWidth, height: maxHeight };
  const top = Math.max(budgetTop, Math.round(budgetTop + (budgetBottom - budgetTop - chrome.header - picture.height) / 2));
  const frame = zoomed
    ? { width: maxWidth, height: Math.max(picture.height, Math.min(maxHeight, budgetBottom - top - chrome.header)) }
    : picture;
  return { columnWidth: maxWidth, top, picture, frame };
};

const TOOLBAR_BUTTON = 24;
const TOOLBAR_GAP = 2;
const PERCENT_BUTTON = 48;
const FIT_BUTTON = 56;
const TITLE_MIN = 72;

export const titleRowFitsScaleControls = (width: number, extraButtons: number): boolean => {
  const always = TITLE_MIN + (3 + extraButtons) * (TOOLBAR_BUTTON + TOOLBAR_GAP);
  return width - always >= PERCENT_BUTTON + FIT_BUTTON + TOOLBAR_GAP * 2;
};
