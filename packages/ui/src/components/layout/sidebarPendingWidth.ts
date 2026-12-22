export const sidebarPendingWidth = (): number => {
  const sidebar = document.querySelector<HTMLElement>('[data-left-sidebar]');
  if (!sidebar) return 0;
  const target = sidebar.dataset.targetWidth !== undefined
    ? Number.parseFloat(sidebar.dataset.targetWidth)
    : Number.parseFloat(sidebar.style.width);
  return Math.round(sidebar.getBoundingClientRect().width - (Number.isFinite(target) ? target : 0));
};
