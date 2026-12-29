import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { cn } from '@/lib/utils';
import {
  formatShortcutForDisplay,
  getEffectiveShortcutCombo,
} from '@/lib/shortcuts';
import { useUIStore } from '@/stores/useUIStore';
import { useConfigStore } from '@/stores/useConfigStore';
import { useAppLinkTrustStore } from '@/stores/appLinkTrustStore';
import { useSettingsDirectory } from '@/hooks/useSettingsDirectory';
import { useProjectsStore } from '@/stores/useProjectsStore';
import { Tooltip, TooltipTrigger } from '@/components/ui/tooltip';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ScrollableOverlay } from '@/components/ui/ScrollableOverlay';
import { ProjectsSidebar } from '@/components/sections/projects/ProjectsSidebar';
import { ProjectsPage } from '@/components/sections/projects/ProjectsPage';
import { openSettingsTabFor } from '@/components/views/openSettingsTabFor';
import { SETTINGS_HOST_PAGES } from '@/components/views/settingsHostPages';
import type { PialoSection } from '@/components/sections/pialo/types';
import { PialoSettingsPage } from '@/components/sections/pialo/PialoSettingsPage';
import { AboutSettings } from '@/components/sections/pialo/AboutSettings';
import { SettingsPageLayout } from '@/components/sections/shared/SettingsPageLayout';
import { SettingsScrollbarTopClearanceContext } from '@/components/sections/shared/settingsScrollbarClearance';
import {
  SETTINGS_SECTION_TITLE_CLASS,
  SettingsAvailabilityProvider,
  SettingsBadge,
} from '@/components/sections/shared/SettingsSection';
import { SettingsDataCacheProvider } from '@/lib/settings/SettingsDataCacheProvider';
import { useDeviceInfo } from '@/lib/device';
import { isDesktopLocalOriginActive, isDesktopShell, isWebRuntime } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { Icon } from "@/components/icon/Icon";
import { settingsPageTitleKey } from '@/lib/settings/pageTitle';
import {
  SETTINGS_PAGE_METADATA,
  getSettingsNavIcon,
  getSettingsPageMeta,
  resolveSettingsSlug,
  type SettingsPageSlug,
  type SettingsRuntimeContext,
  type SettingsPageMeta,
} from '@/lib/settings/metadata';
import { buildSettingsSearchResults, type SettingsSearchResult } from '@/lib/settings/search';
import { acknowledgeNewSettingAnchors, acknowledgeNewSettingPage, getNewSettingPages } from '@/lib/settings/newSettings';
import { isTabbedSettingsPage, settingsTabAnchors, type SettingsTabId } from '@/lib/settings/pageTabs';
import { useSettingsTabsStore } from '@/stores/settingsTabsStore';
import { resetCapabilityDetails } from '@/hooks/useCapabilityDetail';
import { MOBILE_HEADER_BUTTON_CLASS, MOBILE_HEADER_CLASS, MOBILE_HEADER_TITLE_CLASS } from '@/components/ui/mobileHeader';

const CAPABILITY_DETAIL_PAGES = new Set<SettingsPageSlug>([
  'plugins',
  'agents',
  'skills.installed',
  'mcp',
  'projects',
]);

const SETTINGS_SPLIT_SIDEBAR_WIDTH = 280;
const SETTINGS_CLOSE_BUTTON_CLEARANCE = 32;
const SETTINGS_DETAIL_HISTORY_KEY = '__pialoSettingsDetail';
const PENDING_ITEM_MAX_FRAMES = 30;

type MobileStage = 'nav' | 'page-sidebar' | 'page-content';
type SettingsDetailHistoryEntry = {
  page: SettingsPageSlug;
  stage: 'page-content';
};

interface SettingsDetailHistoryCandidate {
  page?: string | null;
  stage?: 'page-content' | null;
}

interface SettingsHistoryState {
  [SETTINGS_DETAIL_HISTORY_KEY]?: SettingsDetailHistoryCandidate | null;
}

interface SettingsViewProps {
  onClose?: () => void;
  forceMobile?: boolean;
  isWindowed?: boolean;
  visiblePageSlugs?: SettingsPageSlug[];
  registerBackHandler?: (handler: (() => boolean) | null) => void;
  initialMobileStage?: MobileStage;
}

const pageOrder: SettingsPageSlug[] = [
  'general',
  'appearance',
  'chat',
  'shortcuts',
  'voice',
  'about',
  'projects',
  'remote-access',
  'providers',
  'behavior',
  'agents',
  'skills.installed',
  'mcp',
  'plugins',
];

const NAV_GROUP_ORDER = ['general', 'projects', 'host', 'content'] as const;

function buildRuntimeContext(isDesktop: boolean, isMobile: boolean): SettingsRuntimeContext {
  const isWeb = !isDesktop && isWebRuntime();
  return { isWeb, isDesktop, isMobile };
}

function isPageAvailable(page: SettingsPageMeta, ctx: SettingsRuntimeContext): boolean {
  if (!page.isAvailable) {
    return true;
  }
  return page.isAvailable(ctx);
}


function getSettingsDetailHistoryEntry(state: SettingsHistoryState | null): SettingsDetailHistoryEntry | null {
  const detail = state?.[SETTINGS_DETAIL_HISTORY_KEY];
  if (detail?.page == null || detail.stage !== 'page-content') {
    return null;
  }

  return { page: resolveSettingsSlug(detail.page), stage: detail.stage };
}

function getCurrentHistoryState(): SettingsHistoryState {
  const state: SettingsHistoryState | null = window.history.state;
  return state ?? {};
}


export const SettingsView: React.FC<SettingsViewProps> = ({ onClose, forceMobile, isWindowed, visiblePageSlugs, initialMobileStage = 'nav', registerBackHandler }) => {
  const { t } = useI18n();
  const deviceInfo = useDeviceInfo();
  const isMobile = forceMobile ?? deviceInfo.isMobile;

  const settingsPageRaw = useUIStore((state) => state.settingsPage);
  const isSettingsDialogOpen = useUIStore((state) => state.isSettingsDialogOpen);
  const setSettingsPage = useUIStore((state) => state.setSettingsPage);
  const openSettingsShortcutOverride = useUIStore((state) => state.shortcutOverrides.open_settings);
  const settingsSlug = resolveSettingsSlug(settingsPageRaw);

  const [, refreshNewSettings] = React.useReducer((revision: number) => revision + 1, 0);
  const [mobileStage, setMobileStage] = React.useState<MobileStage>(initialMobileStage);
  const autoNavSlugRef = React.useRef<string>(settingsSlug);

  React.useEffect(() => {
    if (!isMobile && settingsSlug === 'home') {
      setSettingsPage('general');
    }
  }, [isMobile, setSettingsPage, settingsSlug]);

  const [settingsSearchQuery, setSettingsSearchQuery] = React.useState('');
  const [pendingSearchItemId, setPendingSearchItemId] = React.useState<string | null>(null);
  const [activeSearchResultIndex, setActiveSearchResultIndex] = React.useState(0);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const shouldFocusMobilePageContentRef = React.useRef(false);
  const searchResultRefs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const activeSearchResultIndexRef = React.useRef(0);
  const keyboardSearchNavigationRef = React.useRef(false);

  const isDesktopApp = React.useMemo(() => {
    return isDesktopShell();
  }, []);
  const isDesktopLocalOrigin = React.useMemo(() => {
    return isDesktopShell() && isDesktopLocalOriginActive();
  }, []);
  const isMac = React.useMemo(() => {
    return isDesktopShell() && window.__PIALO_PLATFORM__ === 'darwin';
  }, []);
  const isWindows = React.useMemo(() => {
    return isDesktopShell() && window.__PIALO_PLATFORM__ === 'win32';
  }, []);
  const isLinux = React.useMemo(() => {
    return isDesktopShell() && window.__PIALO_PLATFORM__ === 'linux';
  }, []);


  const runtimeCtx = React.useMemo(
    () => buildRuntimeContext(isDesktopApp, isMobile),
    [isDesktopApp, isMobile],
  );

  const visiblePages = React.useMemo(() => {
    const allowedPages = visiblePageSlugs ? new Set<SettingsPageSlug>(visiblePageSlugs) : null;
    return SETTINGS_PAGE_METADATA
      .filter((page) => page.slug !== 'home')
      .filter((page) => !allowedPages || allowedPages.has(page.slug))
      .filter((page) => isPageAvailable(page, runtimeCtx))
      .filter((page) => !(isMobile && page.slug === 'shortcuts'));
  }, [runtimeCtx, isMobile, visiblePageSlugs]);

  const sortedFilteredPages = React.useMemo(() => {
    const rank = new Map<SettingsPageSlug, number>(pageOrder.map((s, i) => [s, i]));
    return visiblePages
      .slice()
      .sort((a, b) => (rank.get(a.slug) ?? 999) - (rank.get(b.slug) ?? 999));
  }, [visiblePages]);

  const voiceSettings = useConfigStore(useShallow((state) => ({
    showMessageTTSButtons: state.showMessageTTSButtons,
    autoReadAloudEnabled: state.autoReadAloudEnabled,
    voiceProvider: state.voiceProvider,
    dictationEnabled: state.dictationEnabled,
    sttProvider: state.sttProvider,
  })));
  const hasTrustedAppLinks = useAppLinkTrustStore((state) => state.trustedSchemes.length > 0);
  const searchAvailabilityCtx = React.useMemo(
    () => ({ ...runtimeCtx, isDesktopLocalOrigin, isMac, isWindows, isLinux, voiceSettings, hasTrustedAppLinks }),
    [runtimeCtx, isDesktopLocalOrigin, isMac, isWindows, isLinux, voiceSettings, hasTrustedAppLinks],
  );
  const newSettingPages = getNewSettingPages(searchAvailabilityCtx);
  const hasNewSettings = newSettingPages.some((page) => visiblePages.some((visible) => visible.slug === page));
  const generalSettingsTab = useSettingsTabsStore((state) => state.general);
  const remoteAccessSettingsTab = useSettingsTabsStore((state) => state.remoteAccess);
  const providersSettingsTab = useSettingsTabsStore((state) => state.providers);

  React.useEffect(() => {
    if (isMobile && mobileStage === 'nav') return;
    if (!visiblePages.some((visible) => visible.slug === settingsSlug)) return;

    if (isTabbedSettingsPage(settingsSlug)) {
      const tab: SettingsTabId = settingsSlug === 'general'
        ? generalSettingsTab
        : settingsSlug === 'remote-access'
          ? remoteAccessSettingsTab
          : providersSettingsTab;
      if (acknowledgeNewSettingAnchors(settingsTabAnchors(settingsSlug, tab), searchAvailabilityCtx)) {
        refreshNewSettings();
      }
      return;
    }

    if (!newSettingPages.includes(settingsSlug)) return;
    acknowledgeNewSettingPage(settingsSlug, searchAvailabilityCtx);
    refreshNewSettings();
  }, [generalSettingsTab, isMobile, mobileStage, newSettingPages, providersSettingsTab, remoteAccessSettingsTab, searchAvailabilityCtx, settingsSlug, visiblePages]);

  const activeProjectId = useProjectsStore((state) => state.activeProjectId);
  const settingsDirectory = useSettingsDirectory();
  const catalogReloadRevision = useConfigStore((state) => state.catalogReloadRevision);

  React.useEffect(() => {
    if (!isSettingsDialogOpen && !isWindowed) {
      return;
    }

  }, [activeProjectId, catalogReloadRevision, isSettingsDialogOpen, isWindowed, settingsDirectory, settingsSlug]);

  const openPage = React.useCallback((slug: SettingsPageSlug) => {
    setSettingsPage(slug);
    autoNavSlugRef.current = slug;
    if (!isMobile) {
      return;
    }
    const def = getSettingsPageMeta(slug);
    if (!def || def.slug === 'home') {
      setMobileStage('nav');
      return;
    }
    setMobileStage(def.kind === 'split' ? 'page-sidebar' : 'page-content');
  }, [isMobile, setSettingsPage]);

  const activePageMeta = React.useMemo(() => {
    return getSettingsPageMeta(settingsSlug);
  }, [settingsSlug]);


  const pialoSectionBySlug: Partial<Record<SettingsPageSlug, PialoSection>> = React.useMemo(() => ({
    general: 'general',
    appearance: 'visual',
    chat: 'chat',
    shortcuts: 'shortcuts',
    voice: 'voice',
    'remote-access': 'remote-access',
  }), []);

  const getPageTitle = React.useCallback((slug: SettingsPageSlug): string => t(settingsPageTitleKey(slug)), [t]);

  const settingsSearchResults = React.useMemo(() => {
    return buildSettingsSearchResults({
      query: settingsSearchQuery,
      runtimeCtx: searchAvailabilityCtx,
      visiblePageSlugs,
      t,
      getPageTitle,
    });
  }, [getPageTitle, searchAvailabilityCtx, settingsSearchQuery, t, visiblePageSlugs]);

  const prepareSettingsSearchTarget = React.useCallback((result: SettingsSearchResult): string => {
    if (result.id === 'providers.connect') {
      useUIStore.getState().setSettingsProvidersConnectRequested(true);
    }
    if (CAPABILITY_DETAIL_PAGES.has(result.page)) {
      resetCapabilityDetails();
    }
    if (result.page === 'plugins') {
      useUIStore.getState().setPluginsDetailSelection(null);
    }

    openSettingsTabFor(result.id, result.page);

    return result.id;
  }, []);

  const groupedSettingsSearchResults = React.useMemo(() => {
    const groups: Array<{ page: SettingsPageSlug; pageTitle: string; results: SettingsSearchResult[] }> = [];
    const groupByPage = new Map<SettingsPageSlug, { page: SettingsPageSlug; pageTitle: string; results: SettingsSearchResult[] }>();
    for (const result of settingsSearchResults) {
      let group = groupByPage.get(result.page);
      if (!group) {
        group = { page: result.page, pageTitle: result.pageTitle, results: [] };
        groupByPage.set(result.page, group);
        groups.push(group);
      }
      group.results.push(result);
    }
    return groups;
  }, [settingsSearchResults]);

  React.useEffect(() => {
    setActiveSearchResultIndex(0);
    activeSearchResultIndexRef.current = 0;
    keyboardSearchNavigationRef.current = false;
  }, [settingsSearchQuery]);

  React.useEffect(() => {
    activeSearchResultIndexRef.current = activeSearchResultIndex;
  }, [activeSearchResultIndex]);

  React.useEffect(() => {
    searchResultRefs.current[activeSearchResultIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeSearchResultIndex]);

  React.useEffect(() => {
    if (activeSearchResultIndex >= settingsSearchResults.length) {
      setActiveSearchResultIndex(Math.max(0, settingsSearchResults.length - 1));
    }
    searchResultRefs.current.length = settingsSearchResults.length;
  }, [activeSearchResultIndex, settingsSearchResults.length]);

  const openSearchResult = React.useCallback((result: SettingsSearchResult) => {
    const targetId = prepareSettingsSearchTarget(result);
    setPendingSearchItemId(targetId);
    openPage(result.page);
    if (isMobile) {
      setMobileStage('page-content');
    }
  }, [isMobile, openPage, prepareSettingsSearchTarget]);

  const handleSettingsSearchKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!settingsSearchQuery.trim()) {
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      setSettingsSearchQuery('');
      return;
    }

    if (settingsSearchResults.length === 0) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      keyboardSearchNavigationRef.current = true;
      setActiveSearchResultIndex((current) => (current + 1) % settingsSearchResults.length);
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      keyboardSearchNavigationRef.current = true;
      setActiveSearchResultIndex((current) => (current - 1 + settingsSearchResults.length) % settingsSearchResults.length);
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      const safeIndex = ((activeSearchResultIndexRef.current % settingsSearchResults.length) + settingsSearchResults.length) % settingsSearchResults.length;
      const result = settingsSearchResults[safeIndex] ?? settingsSearchResults[0];
      if (result) {
        openSearchResult(result);
      }
    }
  }, [openSearchResult, settingsSearchQuery, settingsSearchResults]);

  const settingsJumpRequest = useUIStore((state) => state.settingsJumpRequest);
  React.useEffect(() => {
    if (!settingsJumpRequest) {
      return;
    }
    const targetSlug = resolveSettingsSlug(settingsJumpRequest.page);
    useUIStore.getState().clearSettingsJumpRequest();
    if (CAPABILITY_DETAIL_PAGES.has(targetSlug)) {
      resetCapabilityDetails();
    }
    if (targetSlug === 'plugins') {
      useUIStore.getState().setPluginsDetailSelection(null);
    }
    if (settingsJumpRequest.itemId) openSettingsTabFor(settingsJumpRequest.itemId, targetSlug);
    setPendingSearchItemId(settingsJumpRequest.itemId);
    openPage(targetSlug);
    if (isMobile) {
      setMobileStage('page-content');
    }
  }, [isMobile, openPage, settingsJumpRequest]);

  React.useEffect(() => {
    const targetId = pendingSearchItemId;
    if (!targetId) {
      return;
    }

    let cancelled = false;
    let attempts = 0;
    let frame = 0;
    const reveal = () => {
      if (cancelled) {
        return;
      }
      const escapedId = globalThis.CSS?.escape
        ? globalThis.CSS.escape(targetId)
        : targetId.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
      const target = containerRef.current?.querySelector<HTMLElement>(`[data-settings-item="${escapedId}"]`);
      if (!target) {
        attempts += 1;
        if (attempts < PENDING_ITEM_MAX_FRAMES) frame = window.requestAnimationFrame(reveal);
        return;
      }
      setPendingSearchItemId(null);
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      target.setAttribute('data-settings-search-highlight', 'true');
      window.setTimeout(() => {
        target.removeAttribute('data-settings-search-highlight');
      }, 1600);
    };
    frame = window.requestAnimationFrame(reveal);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [pendingSearchItemId, settingsSlug]);

  const renderUnavailable = React.useCallback(() => {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <div className="max-w-md text-center">
          <div className={SETTINGS_SECTION_TITLE_CLASS}>{t('settings.view.unavailable.title')}</div>
          <p className="typography-ui text-muted-foreground mt-1">{t('settings.view.unavailable.description')}</p>
        </div>
      </div>
    );
  }, [t]);

  const renderPageSidebar = React.useCallback((slug: SettingsPageSlug, opts: { onItemSelect?: () => void }) => {
    switch (slug) {
      case 'projects':
        return <ProjectsSidebar onItemSelect={opts.onItemSelect} />;
      default:
        return null;
    }
  }, []);

  const renderPageContent = React.useCallback((slug: SettingsPageSlug) => {
    const meta = getSettingsPageMeta(slug);
    if (meta && !isPageAvailable(meta, runtimeCtx)) {
      return renderUnavailable();
    }

    const hostPage = SETTINGS_HOST_PAGES.get(slug);
    if (hostPage) {
      const Page = hostPage;
      return <Page />;
    }

    switch (slug) {
      case 'projects':
        return <ProjectsPage />;
      case 'about':
        return (
          <SettingsPageLayout title={t('settings.page.about.title')} showSaveStatus={false} namedBySidebar>
            <AboutSettings />
          </SettingsPageLayout>
        );
      case 'general':
      case 'appearance':
      case 'chat':
      case 'shortcuts':
      case 'voice':
      case 'remote-access': {
        const section = pialoSectionBySlug[slug] ?? 'visual';
        return <PialoSettingsPage section={section} />;
      }
      case 'home':
      default:
        return null;
    }
  }, [pialoSectionBySlug, renderUnavailable, runtimeCtx, t]);

  React.useEffect(() => {
    if (!isMobile) {
      return;
    }
    if (mobileStage !== 'nav') {
      return;
    }
    if (settingsSlug === 'home') {
      return;
    }
    if (autoNavSlugRef.current === settingsSlug) {
      return;
    }
    const def = getSettingsPageMeta(settingsSlug);
    if (!def || def.slug === 'home') {
      return;
    }
    autoNavSlugRef.current = settingsSlug;
    setMobileStage(def.kind === 'split' ? 'page-sidebar' : 'page-content');
  }, [isMobile, mobileStage, settingsSlug]);

  const showBackButton = isMobile && mobileStage !== 'nav';
  const backButtonTargetsPageSidebar = isMobile
    && mobileStage === 'page-content'
    && activePageMeta?.kind === 'split';
  const mobileBackButtonLabel = backButtonTargetsPageSidebar
    ? t('settings.view.actions.back')
    : showBackButton
      ? t('settings.view.actions.backToSettings')
      : t('settings.view.actions.closeSettings');
  const openSettingsCombo = getEffectiveShortcutCombo(
    'open_settings',
    openSettingsShortcutOverride === undefined ? undefined : { open_settings: openSettingsShortcutOverride },
  );
  const closeSettingsTitle = openSettingsCombo
    ? t('settings.view.actions.closeSettingsWithShortcut', {
        shortcut: formatShortcutForDisplay(openSettingsCombo),
      })
    : t('settings.view.actions.closeSettings');

  const pushMobileSplitDetailHistory = React.useCallback((slug: SettingsPageSlug) => {
    if (registerBackHandler) {
      return;
    }

    const currentDetail = getSettingsDetailHistoryEntry(window.history.state);
    if (currentDetail?.page === slug && currentDetail.stage === 'page-content') {
      return;
    }

    window.history.pushState(
      {
        ...getCurrentHistoryState(),
        [SETTINGS_DETAIL_HISTORY_KEY]: { page: slug, stage: 'page-content' },
      },
      '',
      window.location.href,
    );
  }, [registerBackHandler]);

  const handleMobilePageSidebarItemSelect = React.useCallback(() => {
    shouldFocusMobilePageContentRef.current = true;
    setMobileStage('page-content');
    pushMobileSplitDetailHistory(settingsSlug);
  }, [pushMobileSplitDetailHistory, settingsSlug]);

  React.useEffect(() => {
    if (!isMobile || mobileStage !== 'page-content' || !shouldFocusMobilePageContentRef.current) {
      return;
    }

    shouldFocusMobilePageContentRef.current = false;
    const frame = window.requestAnimationFrame(() => {
      containerRef.current
        ?.querySelector<HTMLElement>('[data-settings-page-heading]')
        ?.focus({ preventScroll: true });
    });

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [isMobile, mobileStage, settingsSlug]);

  const handleBack = React.useCallback(() => {
    if (backButtonTargetsPageSidebar) {
      const currentDetail = getSettingsDetailHistoryEntry(window.history.state);
      if (currentDetail?.page === settingsSlug) {
        window.history.back();
        return;
      }
      setMobileStage('page-sidebar');
      return;
    }

    setMobileStage('nav');
  }, [backButtonTargetsPageSidebar, settingsSlug]);

  React.useEffect(() => {
    if (!registerBackHandler) {
      return;
    }
    registerBackHandler(() => {
      if (!isMobile || mobileStage === 'nav') {
        return false;
      }
      handleBack();
      return true;
    });
    return () => registerBackHandler(null);
  }, [handleBack, isMobile, mobileStage, registerBackHandler]);

  React.useEffect(() => {
    if (!isMobile || registerBackHandler) {
      return;
    }

    const handlePopState = (event: PopStateEvent) => {
      if (getSettingsPageMeta(settingsSlug)?.kind !== 'split') {
        return;
      }

      const detail = getSettingsDetailHistoryEntry(event.state);
      if (detail?.page === settingsSlug) {
        setMobileStage('page-content');
        return;
      }

      setMobileStage((stage) => stage === 'page-content' ? 'page-sidebar' : stage);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [isMobile, registerBackHandler, settingsSlug]);

  const renderSettingsNav = () => {
    const hasSearchQuery = settingsSearchQuery.trim().length > 0;

    return (
      <div className="flex h-full flex-col overflow-hidden">
        <div className={isMobile ? 'px-2 pt-1' : 'px-4 pt-3'}>
          <div className={isMobile
            ? 'flex h-9 items-center gap-2 border-b border-edge-muted px-2.5 text-muted-foreground'
            : 'tr-surface-elevated tr-raised tr-field flex h-7 items-center gap-1.5 rounded-md bg-[var(--surface-elevated)] ps-2 pe-1 text-muted-foreground'}
          >
            <Icon name="search" className="size-3.5 shrink-0" />
            <input
              value={settingsSearchQuery}
              onChange={(event) => setSettingsSearchQuery(event.target.value)}
              onKeyDown={handleSettingsSearchKeyDown}
              placeholder={t('settings.view.search.placeholder')}
              aria-label={t('settings.view.search.aria')}
              data-settings-search=""
              className={cn(isMobile ? 'typography-meta' : 'typography-ui-label', 'min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground')}
            />
            {hasSearchQuery ? (
              <button
                type="button"
                onClick={() => setSettingsSearchQuery('')}
                aria-label={t('settings.view.search.clear')}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-interactive-hover hover:text-foreground sm:h-5 sm:w-5"
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            ) : !isMobile && openSettingsCombo ? (
              <kbd className="tr-tile-inset pointer-events-none shrink-0 rounded-sm px-1.5 py-0.5 typography-micro leading-none text-muted-foreground">
                {formatShortcutForDisplay(openSettingsCombo)}
              </kbd>
            ) : null}
          </div>
        </div>

        <ScrollableOverlay
          outerClassName="flex-1 min-h-0"
          disableHorizontal
          useScrollShadow
          scrollShadowSurface={isMobile ? 'var(--background)' : 'var(--sidebar)'}
        >
          <div className="flex flex-col gap-0.5 px-4 pt-4 pb-2">
            {hasSearchQuery ? (
              settingsSearchResults.length > 0 ? (() => {
                let resultIndex = 0;
                return groupedSettingsSearchResults.map((group) => (
                  <div key={group.page} className="space-y-0.5">
                    <div className="px-2 pb-0.5 pt-2 typography-micro font-medium text-muted-foreground">
                      {group.pageTitle}
                    </div>
                    {group.results.map((result) => {
                      const currentIndex = resultIndex;
                      resultIndex += 1;
                      const active = currentIndex === activeSearchResultIndex;
                      const hasDescription = Boolean(result.description);
                      return (
                        <button
                          key={result.id}
                          type="button"
                          ref={(element) => {
                            searchResultRefs.current[currentIndex] = element;
                          }}
                          onMouseMove={() => {
                            keyboardSearchNavigationRef.current = false;
                            setActiveSearchResultIndex(currentIndex);
                          }}
                          onClick={() => openSearchResult(result)}
                          className={cn(
                            'flex w-full flex-col rounded-md px-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            hasDescription ? 'min-h-11 py-1.5' : 'py-2',
                            active ? 'bg-interactive-selection' : 'hover:bg-interactive-hover'
                          )}
                        >
                          <span className="typography-ui-label text-foreground truncate">{result.title}</span>
                          {hasDescription && (
                            <span className="typography-micro text-muted-foreground line-clamp-2">{result.description}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ));
              })() : (
                <div className="px-2 py-6 text-center typography-ui text-muted-foreground">
                  {t('settings.view.search.noResults')}
                </div>
              )
            ) : (() => {
              const pagesByGroup = new Map<string, typeof sortedFilteredPages>();
              for (const page of sortedFilteredPages) {
                const group = page.group;
                const existing = pagesByGroup.get(group);
                if (existing) {
                  existing.push(page);
                } else {
                  pagesByGroup.set(group, [page]);
                }
              }

              const visibleGroups = NAV_GROUP_ORDER
                .map((group) => ({ group, pages: pagesByGroup.get(group) ?? [] }))
                .filter((entry) => entry.pages.length > 0);

              return visibleGroups.map(({ group, pages }, groupIndex) => (
                <div key={group} className="space-y-0.5">
                  <div
                    className={cn(
                      'px-3 pb-1 text-muted-foreground sm:px-2 sm:pb-0.5',
                      isMobile ? 'typography-micro font-semibold uppercase tracking-wide' : 'typography-ui-label font-medium',
                      groupIndex === 0 ? 'pt-1' : 'pt-4 sm:pt-3',
                    )}
                  >
                    {t(`settings.view.nav.group.${group}`)}
                  </div>
                  {pages.map((page) => {
                    const selected = settingsSlug === page.slug && !(isMobile && mobileStage === 'nav');
                    const iconName = getSettingsNavIcon(page.slug);
                    if (!iconName) return null;

                    return (
                      <Tooltip key={page.slug}>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={() => openPage(page.slug)}
                            aria-current={selected ? 'page' : undefined}
                            className={cn(
                              'flex h-11 w-full items-center gap-2.5 rounded-md px-3 overflow-hidden sm:h-8 sm:gap-2 sm:px-2',
                              selected
                                ? 'tr-selected text-foreground'
                                : 'text-foreground hover:bg-interactive-hover'
                            )}
                          >
                            <Icon name={iconName} className="h-[18px] w-[18px] shrink-0 sm:h-4 sm:w-4" />
                            <span className="flex items-center gap-1.5 whitespace-nowrap overflow-hidden transition-opacity duration-150 opacity-100">
                              <span className="typography-ui-label font-normal truncate">{getPageTitle(page.slug)}</span>
                              {newSettingPages.includes(page.slug) && (
                                <SettingsBadge>{t('settings.view.badge.new')}</SettingsBadge>
                              )}
                            </span>
                          </button>
                        </TooltipTrigger>
                      </Tooltip>
                    );
                  })}
                </div>
              ));
            })()}
          </div>
        </ScrollableOverlay>
      </div>
    );
  };

  const renderMobileStage = () => {
    if (mobileStage === 'nav') {
      return (
        <div className="flex-1 min-h-0 overflow-hidden bg-background">
          <div className="flex h-full min-h-0 flex-col">
            <ErrorBoundary>{renderSettingsNav()}</ErrorBoundary>
          </div>
        </div>
      );
    }

    if (!activePageMeta) {
      return <div className="flex-1 bg-background" />;
    }

    if (mobileStage === 'page-sidebar') {
      if (activePageMeta.kind !== 'split') {
        const fallback = renderPageContent(settingsSlug);
        return (
          <ScrollableOverlay outerClassName="flex-1 min-h-0" className="bg-background" disableHorizontal>
            <ErrorBoundary>{fallback}</ErrorBoundary>
          </ScrollableOverlay>
        );
      }
      return (
        <ScrollableOverlay outerClassName="flex-1 min-h-0" className="bg-background" disableHorizontal>
          <ErrorBoundary>
            {renderPageSidebar(settingsSlug, { onItemSelect: handleMobilePageSidebarItemSelect })}
          </ErrorBoundary>
        </ScrollableOverlay>
      );
    }

    const content = renderPageContent(settingsSlug);

    return (
      <ScrollableOverlay outerClassName="flex-1 min-h-0" className="bg-background" disableHorizontal>
        <ErrorBoundary>{content}</ErrorBoundary>
      </ScrollableOverlay>
    );
  };

  const renderDesktopContent = () => {
    if (!activePageMeta || settingsSlug === 'home') {
      return null;
    }

    const scrollbarTopClearance = onClose ? SETTINGS_CLOSE_BUTTON_CLEARANCE : 0;
    const content = (
      <SettingsScrollbarTopClearanceContext.Provider value={scrollbarTopClearance}>
        <ErrorBoundary>{renderPageContent(settingsSlug)}</ErrorBoundary>
      </SettingsScrollbarTopClearanceContext.Provider>
    );

    if (activePageMeta.kind === 'split') {
      return (
        <div className="flex h-full min-h-0 overflow-hidden">
          <div className={'border-e bg-sidebar'} style={{ width: SETTINGS_SPLIT_SIDEBAR_WIDTH, minWidth: SETTINGS_SPLIT_SIDEBAR_WIDTH, borderColor: 'var(--interactive-border)' }}>
            <ErrorBoundary>{renderPageSidebar(settingsSlug, {})}</ErrorBoundary>
          </div>
          <ScrollableOverlay outerClassName="flex-1 min-h-0" className="bg-background" disableHorizontal verticalTrackStart={scrollbarTopClearance}>
            {content}
          </ScrollableOverlay>
        </div>
      );
    }

    return (
      <ScrollableOverlay outerClassName="h-full min-h-0" className="bg-background" disableHorizontal verticalTrackStart={scrollbarTopClearance}>
        {content}
      </ScrollableOverlay>
    );
  };

  return (
    <SettingsAvailabilityProvider value={searchAvailabilityCtx}>
    <SettingsDataCacheProvider>
    <div ref={containerRef} data-settings-view="true" className={cn('relative flex h-full min-h-0 flex-col overflow-hidden bg-background')}>
      {isMobile ? (
        <div
          className={cn(
            MOBILE_HEADER_CLASS,
            mobileStage !== 'nav' && 'border-b border-edge',
            'bg-background'
          )}
        >
          {showBackButton ? (
            <button
              type="button"
              onClick={handleBack}
              aria-label={mobileBackButtonLabel}
              className={MOBILE_HEADER_BUTTON_CLASS}
            >
              <Icon name="arrow-left" className="h-5 w-5" />
            </button>
          ) : null}

          <div className={cn('flex min-w-0 flex-1 items-center gap-2 truncate px-1', MOBILE_HEADER_TITLE_CLASS)}>
            <span className="truncate">
              {mobileStage === 'nav'
                ? t('settings.view.home.title')
                : (activePageMeta ? getPageTitle(activePageMeta.slug) : t('settings.view.home.title'))}
            </span>
            {(mobileStage === 'nav' && hasNewSettings) && (
              <SettingsBadge>{t('settings.view.badge.new')}</SettingsBadge>
            )}
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('settings.view.actions.closeSettings')}
              title={closeSettingsTitle}
              className={MOBILE_HEADER_BUTTON_CLASS}
            >
              <Icon name="close" className="h-5 w-5" />
            </button>
          )}
        </div>
      ) : (
        <>
          {showBackButton && (
            <div className={cn('absolute inset-s-3 z-50', isWindowed ? 'top-2' : 'top-3')}>
              <button
                type="button"
                onClick={handleBack}
                aria-label={t('settings.view.actions.back')}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg p-2 text-muted-foreground hover:text-foreground hover:bg-interactive-hover/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon name="arrow-left-s" className="h-5 w-5" />
              </button>
            </div>
          )}

      {onClose && (
        <div className={cn('absolute inset-e-0.5 z-50', isWindowed ? 'top-0.5' : 'top-1')}>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('settings.view.actions.closeSettings')}
            title={closeSettingsTitle}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-interactive-hover/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Icon name="close" className="size-4" />
          </button>
        </div>
      )}
        </>
      )}

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {isMobile ? (
          renderMobileStage()
        ) : (
          <>
            <div
              className={cn(
                'relative flex h-full min-h-0 w-36 min-w-36 flex-col overflow-hidden border-e sm:w-64 sm:min-w-64',
                isDesktopApp
                  ? 'bg-sidebar'
                  : 'bg-sidebar',
              )}
              style={{
                borderColor: 'var(--interactive-border)',
              }}
            >
              <ErrorBoundary>
                {renderSettingsNav()}
              </ErrorBoundary>
            </div>

            <div className="flex-1 overflow-hidden bg-background">
              {renderDesktopContent()}
            </div>
          </>
        )}
      </div>
    </div>
    </SettingsDataCacheProvider>
    </SettingsAvailabilityProvider>
  );
};
