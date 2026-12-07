if (Object.hasOwn(globalThis, 'window') && globalThis.parent === globalThis.window) {
  document.documentElement.setAttribute('data-pialo-standalone', '');
  Object.defineProperty(globalThis, 'pialo', { configurable: true, value: Object.freeze({ standalone: true }) });
  document.addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href') ?? '';
    if (!/^(?:https?:\/\/|mailto:)/i.test(href)) return;
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }, true);
}
