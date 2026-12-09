type StandaloneJson = null | boolean | number | string | StandaloneJson[] | { [key: string]: StandaloneJson };

type StandaloneWidgetState = {
  modelContent: StandaloneJson;
  privateContent: StandaloneJson;
};

const WIDGET_STATE_MAX_BYTES = 16 * 1024;

(() => {
  if (!Object.hasOwn(globalThis, 'window') || globalThis.parent !== globalThis.window) return;
  document.documentElement.setAttribute('data-pialo-standalone', '');
  let widgetState: StandaloneWidgetState = { modelContent: null, privateContent: null };

  const tagOf = (value: StandaloneJson): string => Object.prototype.toString.call(value);

  const isRecord = (value: StandaloneJson): value is { [key: string]: StandaloneJson } => (
    tagOf(value) === '[object Object]'
  );

  const checkOf = (value: StandaloneJson, seen: Set<StandaloneJson>): string | null => {
    if (value === null) return null;
    const tag = tagOf(value);
    if (tag === '[object String]' || tag === '[object Boolean]') return null;
    if (tag === '[object Number]') return Number.isFinite(value) ? null : 'The widget state cannot hold NaN or Infinity';
    if (seen.has(value)) return 'The widget state cannot be circular';
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) {
        const problem = checkOf(item, seen);
        if (problem !== null) return problem;
      }
      seen.delete(value);
      return null;
    }
    if (!isRecord(value)) return 'The widget state can only hold JSON values';
    if (value.type === 'image') return 'The widget state cannot hold an image attachment';
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') return 'The widget state cannot hold a prototype key';
      const problem = checkOf(item, seen);
      if (problem !== null) return problem;
    }
    seen.delete(value);
    return null;
  };

  const stateProblemOf = (value: StandaloneWidgetState): string | null => {
    if (tagOf(value) !== '[object Object]') return 'The widget state must be an object';
    if (!Object.hasOwn(value, 'modelContent') || !Object.hasOwn(value, 'privateContent')) {
      return 'modelContent and privateContent are required';
    }
    const modelProblem = checkOf(value.modelContent, new Set());
    if (modelProblem !== null) return modelProblem;
    const privateProblem = checkOf(value.privateContent, new Set());
    if (privateProblem !== null) return privateProblem;
    let text: string;
    try {
      text = JSON.stringify({ modelContent: value.modelContent, privateContent: value.privateContent });
    } catch {
      return 'The widget state cannot be circular';
    }
    if (text.length === 0) return 'The widget state must be JSON serializable';
    if (new TextEncoder().encode(text).length > WIDGET_STATE_MAX_BYTES) return `The widget state is limited to ${WIDGET_STATE_MAX_BYTES} bytes`;
    return null;
  };

  const darkQuery = window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;

  const announceGlobals = (): void => {
    const appearance = darkQuery?.matches === true ? 'dark' : 'light';
    try {
      window.dispatchEvent(new CustomEvent('pialo:set_globals', { detail: { appearance, variables: {} } }));
    } catch {
      return;
    }
  };

  const setWidgetState = (next: StandaloneWidgetState): Promise<boolean> => {
    const problem = stateProblemOf(next);
    if (problem !== null) return Promise.reject(new TypeError(problem));
    widgetState = { modelContent: next.modelContent, privateContent: next.privateContent };
    announceGlobals();
    return Promise.resolve(true);
  };

  darkQuery?.addEventListener('change', () => announceGlobals());
  announceGlobals();

  Object.defineProperty(globalThis, 'pialo', {
    configurable: true,
    value: {
      standalone: true,
      get widgetState(): StandaloneWidgetState {
        return widgetState;
      },
      setWidgetState,
      sendFollowUpMessage: () => Promise.resolve(false),
    },
  });
  document.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    if (!link) return;
    const href = (link.getAttribute('href') ?? '').trim();
    if (!/^(?:https?:\/\/|mailto:)/i.test(href)) return;
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }, true);
})();

