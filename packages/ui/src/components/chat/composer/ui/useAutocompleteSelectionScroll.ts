import React from 'react';

export function useAutocompleteSelectionScroll<T extends HTMLElement>(
  selectedIndex: number,
  itemRefs: React.RefObject<(T | null)[]>,
) {
  const listRef = React.useRef<HTMLElement | null>(null);
  const [keyboardRequest, onKeyboardNavigate] = React.useReducer((value: number) => value + 1, 0);

  React.useLayoutEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, keyboardRequest, itemRefs]);

  return { listRef, onKeyboardNavigate };
}
