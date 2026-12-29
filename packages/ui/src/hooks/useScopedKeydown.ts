import React from 'react';

export function useScopedKeydown(
  ref: React.RefObject<HTMLElement | null>,
  handler: (event: KeyboardEvent, root: HTMLElement) => void,
): void {
  const handlerRef = React.useRef(handler);
  React.useLayoutEffect(() => {
    handlerRef.current = handler;
  });

  React.useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const listener = (event: KeyboardEvent) => handlerRef.current(event, root);
    root.addEventListener('keydown', listener);
    return () => root.removeEventListener('keydown', listener);
  }, [ref]);
}
