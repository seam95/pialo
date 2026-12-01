const ALL_BUILT_IN_MOBILE_WORKSPACE_TABS = ['status', 'changes', 'files', 'terminal'] as const;

export type BuiltInMobileWorkspaceTab = (typeof ALL_BUILT_IN_MOBILE_WORKSPACE_TABS)[number];
export type MobileWorkspaceTab = BuiltInMobileWorkspaceTab;

const isBuiltInMobileWorkspaceTab = (id: string): id is BuiltInMobileWorkspaceTab =>
  (ALL_BUILT_IN_MOBILE_WORKSPACE_TABS as readonly string[]).includes(id);

export const orderMobileWorkspaceTabs = (order: readonly string[]): MobileWorkspaceTab[] => {
  const ordered = order.filter(isBuiltInMobileWorkspaceTab)
    .filter((id, index, all) => all.indexOf(id) === index);
  ALL_BUILT_IN_MOBILE_WORKSPACE_TABS.forEach((id, index) => {
    if (ordered.includes(id)) return;
    const followers = ALL_BUILT_IN_MOBILE_WORKSPACE_TABS.slice(index + 1)
      .map((next) => ordered.indexOf(next))
      .filter((position) => position >= 0);
    ordered.splice(followers.length > 0 ? Math.min(...followers) : ordered.length, 0, id);
  });
  return ordered;
};

export const storedMobileWorkspaceTabOrder = (order: readonly string[], _previous: readonly string[]): string[] =>
  orderMobileWorkspaceTabs(order);

export const shownMobileWorkspaceTabs = (
  order: readonly string[],
  hidden: readonly string[],
): MobileWorkspaceTab[] => {
  const all = orderMobileWorkspaceTabs(order);
  const shown = all.filter((id) => !hidden.includes(id));
  return shown.length > 0 ? shown : all;
};

export const stripMobileWorkspaceTabs = (
  order: readonly string[],
  hidden: readonly string[],
  active: MobileWorkspaceTab,
): MobileWorkspaceTab[] => {
  const shown = shownMobileWorkspaceTabs(order, hidden);
  if (shown.includes(active)) return shown;
  return orderMobileWorkspaceTabs(order).filter((id) => id === active || shown.includes(id));
};
