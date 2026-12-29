import React from 'react';
import { toast } from 'sonner';

import type {
  TweakRegistrationMessage,
  TweakTargetSnapshot,
  TweakValue,
  VisualizationMode,
  VisualizationWidgetStatePayload,
} from '@pialo/contracts';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { PRESSED_CLASS, ToolbarButton, ToolbarTooltipButton } from '@/components/ui/action-toolbar';
import { BusyDots } from '@/components/ui/busy-dots';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import type { JsonValue } from '@/lib/pi/model';
import { piClient } from '@/lib/pi/client';
import { useConfigStore } from '@/stores/useConfigStore';
import { useUIStore } from '@/stores/useUIStore';
import { useSessionUIStore } from '@/sync/session-ui-store';
import {
  useVisualizationStateEntry,
  useVisualizationStateRecord,
  useVisualizationStateStore,
} from '@/stores/useVisualizationStateStore';
import { useVisualizationTweakEntry, useVisualizationTweakStore } from '@/stores/useVisualizationTweakStore';
import { useVisualizationFollowUp, type VisualizationFollowUpRequest } from '@/hooks/useVisualizationFollowUp';
import { useVisualizationStateSession } from '@/hooks/useVisualizationStateSession';
import { useVisualizationTweakSession } from '@/hooks/useVisualizationTweakSession';
import { FollowUpConfirmDialog } from './FollowUpConfirmDialog';
import { TweakPanel } from './TweakPanel';
import { computeTweakDiff, formatTweakDiffPrompt } from './tweakDiff';
import { useI18n } from '@/lib/i18n';
import { getRuntimeKey } from '@/lib/runtime-switch';
import { cn } from '@/lib/utils';
import { saveFile } from '../message/parts/saveFile';
import { TextSelectionMenu } from '../message/TextSelectionMenu';
import { buildSelfContainedExportDocument } from './exportModules';
import {
  rememberVisualizationHeight,
  rememberedVisualizationHeight,
  visualizationFileName,
  visualizationPartId,
} from './visualizationFrameModel';
import { useVisualizationDocument, type ProvidedVisualizationDocument } from '@/hooks/useVisualizationDocument';
import { useVisualizationWideMode } from '@/hooks/useVisualizationWideMode';

const DEFAULT_HEIGHT = 320;
const EMPTY_GROUPS: readonly TweakTargetSnapshot[] = [];
const EMPTY_EDITS: Readonly<Record<string, TweakValue>> = {};
const EMPTY_TWEAK_PREVIEW: Readonly<Record<string, TweakValue>> = {};

const fileTitle = (title: string | undefined, path: string): string => (
  title?.trim() || path.split(/[\\/]/).at(-1) || ''
);

export interface VisualizationFrameProps {
  sessionId: string;
  directory: string;
  messageId: string;
  entryId: string | undefined;
  refIndex: number;
  path: string;
  requestedTitle?: string | undefined;
  requestedMode?: VisualizationMode | undefined;
  isIncomplete: boolean;
  readOnly?: boolean;
}

interface VisualizationChromeProps {
  id: string;
  touchOpen: boolean;
  wide: boolean;
  onToggleWide: () => void;
  onOpenSource: () => void;
  onOpenFullscreen: () => void;
  onDownload: () => void;
  downloading: boolean;
  tweak?: React.ReactNode;
}

function VisualizationChrome({
  id,
  touchOpen,
  wide,
  onToggleWide,
  onOpenSource,
  onOpenFullscreen,
  onDownload,
  downloading,
  tweak,
}: VisualizationChromeProps) {
  const { t } = useI18n();
  return (
    <div
      id={id}
      data-visualization-toolbar=""
      data-open={touchOpen ? 'true' : 'false'}
      className={cn(
        'pointer-events-none flex items-center gap-1 rounded-lg p-1 opacity-0 transition-opacity duration-150 delay-[400ms] motion-reduce:transition-none tr-glass-popover tr-glass-floating',
        'group-hover/toolbar:pointer-fine:pointer-events-auto group-hover/toolbar:pointer-fine:opacity-100 group-hover/toolbar:pointer-fine:delay-150',
        'group-has-[:focus-visible]/viz:pointer-events-auto group-has-[:focus-visible]/viz:opacity-100 group-has-[:focus-visible]/viz:delay-0',
        'group-has-[[data-tweak-trigger][aria-expanded=true]]/viz:pointer-events-auto group-has-[[data-tweak-trigger][aria-expanded=true]]/viz:opacity-100 group-has-[[data-tweak-trigger][aria-expanded=true]]/viz:delay-0',
        'pointer-coarse:data-[open=false]:hidden pointer-coarse:data-[open=true]:pointer-events-auto pointer-coarse:data-[open=true]:opacity-100 pointer-coarse:data-[open=true]:delay-0',
      )}
    >
      {tweak}
      <ToolbarTooltipButton
        label={t(wide ? 'chat.visualize.regular' : 'chat.visualize.wide')}
        icon="expand-horizontal"
        pressed={wide}
        onClick={onToggleWide}
      />
      <ToolbarTooltipButton
        label={t('chat.visualize.source')}
        icon="code"
        onClick={onOpenSource}
      />
      <ToolbarTooltipButton
        label={t('chat.visualize.fullscreen')}
        icon="fullscreen"
        onClick={onOpenFullscreen}
      />
      <ToolbarTooltipButton
        label={t('chat.visualize.download')}
        icon="download"
        onClick={onDownload}
        disabled={downloading}
      />
    </div>
  );
}

interface VisualizationActionsProps {
  id: string;
  wide: boolean;
  onToggleWide: () => void;
  onOpenSource: () => void;
  onOpenFullscreen: () => void;
  onDownload: () => void;
  downloading: boolean;
  tweak: React.ReactNode;
}

function VisualizationActions({
  id,
  wide,
  onToggleWide,
  onOpenSource,
  onOpenFullscreen,
  onDownload,
  downloading,
  tweak,
}: VisualizationActionsProps) {
  const { t } = useI18n();
  const [touchOpen, setTouchOpen] = React.useState(false);
  return (
    <>
      <VisualizationChrome
        id={id}
        touchOpen={touchOpen}
        wide={wide}
        onToggleWide={onToggleWide}
        onOpenSource={onOpenSource}
        onOpenFullscreen={onOpenFullscreen}
        onDownload={onDownload}
        downloading={downloading}
        tweak={tweak}
      />
      <ToolbarButton
        data-visualization-toolbar-toggle=""
        className={cn('ms-1 hidden pointer-coarse:inline-flex pointer-coarse:size-8', touchOpen && PRESSED_CLASS)}
        label={t('chat.visualize.moreActions')}
        icon="more"
        aria-expanded={touchOpen}
        aria-controls={id}
        onClick={() => setTouchOpen((value) => !value)}
      />
    </>
  );
}

function VisualizationSkeleton({ label }: { label: string }) {
  return (
    <div
      data-visualization-skeleton=""
      aria-live="polite"
      className="absolute inset-0 flex items-center justify-center gap-2 overflow-hidden rounded-xl border border-edge bg-card typography-meta text-muted-foreground"
    >
      <Skeleton className="absolute inset-0 rounded-xl" />
      <span className="relative flex items-center gap-2">
        <Spinner />
        <span>{label}<BusyDots /></span>
      </span>
    </div>
  );
}

function VisualizationMirror({
  provided,
  sessionId,
  directory,
  messageId,
  entryId,
  refIndex,
  path,
  title,
  widgetRecord,
  widgetLoaded,
  tweakPreview,
  onWidgetStateWrite,
  onFollowUp,
}: {
  provided: ProvidedVisualizationDocument;
  sessionId: string;
  directory: string;
  messageId: string;
  entryId: string | undefined;
  refIndex: number;
  path: string;
  title: string;
  widgetRecord: ReturnType<typeof useVisualizationStateRecord>;
  widgetLoaded: boolean;
  tweakPreview: Readonly<Record<string, TweakValue>>;
  onWidgetStateWrite?: (state: VisualizationWidgetStatePayload) => Promise<{ ok: true } | { ok: false; error: string }>;
  onFollowUp?: (request: VisualizationFollowUpRequest) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const document = useVisualizationDocument({
    sessionId,
    directory,
    messageId,
    entryId,
    refIndex,
    path,
    enabled: true,
    partId: visualizationPartId(messageId, refIndex),
    quoteBridge: false,
    contained: true,
    lazy: false,
    provided,
    widgetRecord,
    widgetLoaded,
    onWidgetStateWrite,
    onFollowUp,
    tweakPreview,
    frameRef,
    containerRef,
  });
  return (
    <div ref={containerRef} className="relative mx-5 mb-5 h-[min(78vh,900px)] overflow-hidden">
      <iframe
        key={document.frameKey}
        ref={frameRef}
        title={title}
        srcDoc={provided.srcDoc}
        sandbox="allow-scripts allow-forms"
        className="block size-full border-0 bg-transparent"
        onPointerEnter={() => document.postPointer(true)}
        onPointerLeave={() => document.postPointer(false)}
      />
      {document.phase === 'ready' ? null : (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-background/80 typography-meta text-muted-foreground">
          {document.phase === 'error' ? <span>{t('chat.visualize.failed')}</span> : <Spinner />}
        </div>
      )}
    </div>
  );
}

export function VisualizationFrame({
  sessionId,
  directory,
  messageId,
  entryId,
  refIndex,
  path,
  requestedTitle,
  requestedMode,
  isIncomplete,
  readOnly = false,
}: VisualizationFrameProps) {
  const { t } = useI18n();
  const showMessageTTSButtons = useConfigStore((state) => state.showMessageTTSButtons);
  const partId = visualizationPartId(messageId, refIndex);
  const handleHeight = React.useCallback((height: number) => rememberVisualizationHeight(partId, height), [partId]);
  const frameRef = React.useRef<HTMLIFrameElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = React.useState(false);
  const [sourceOpen, setSourceOpen] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);
  const downloadingRef = React.useRef(false);
  const [widthChoice, setWidthChoice] = React.useState<{ key: string; wide: boolean } | null>(null);
  const enabled = !isIncomplete;
  const currentSessionId = useSessionUIStore((state) => state.currentSessionId);
  const followUp = useVisualizationFollowUp({
    sessionId,
    directory,
    readOnly,
    active: currentSessionId === sessionId,
  });
  const stateEntry = useVisualizationStateEntry(sessionId);
  const widgetRecord = useVisualizationStateRecord(sessionId, entryId, refIndex);
  useVisualizationStateSession(sessionId);
  const [comparingOriginal, setComparingOriginal] = React.useState(false);
  const runtimeKey = getRuntimeKey();
  const tweakEntry = useVisualizationTweakEntry(partId);
  useVisualizationTweakSession(partId);
  const tweakGroups = tweakEntry?.groups ?? EMPTY_GROUPS;
  const tweakEdits = tweakEntry?.edits ?? EMPTY_EDITS;
  const tweakPreview = comparingOriginal ? EMPTY_TWEAK_PREVIEW : tweakEdits;
  const handleTweakRegister = React.useCallback((registration: TweakRegistrationMessage) => {
    useVisualizationTweakStore.getState().register(partId, registration, runtimeKey);
  }, [partId, runtimeKey]);
  const handleTweakUpdate = React.useCallback((registration: TweakRegistrationMessage) => {
    useVisualizationTweakStore.getState().update(partId, registration, runtimeKey);
  }, [partId, runtimeKey]);
  const handleTweakDispose = React.useCallback((groupId: string) => {
    useVisualizationTweakStore.getState().removeGroup(partId, groupId, runtimeKey);
  }, [partId, runtimeKey]);
  const handleTweakChange = React.useCallback((controlId: string, value: TweakValue) => {
    useVisualizationTweakStore.getState().setEdit(partId, controlId, value, runtimeKey);
  }, [partId, runtimeKey]);
  const handleTweakReset = React.useCallback(() => {
    const controls = tweakGroups
      .filter((group) => group.visible)
      .flatMap((group) => group.controls);
    useVisualizationTweakStore.getState().resetEditsFor(partId, controls, runtimeKey);
  }, [partId, runtimeKey, tweakGroups]);
  const writeWidgetState = React.useCallback(async (
    state: VisualizationWidgetStatePayload,
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!entryId) return { ok: false, error: 'The frame has no entry id' };
    try {
      const record = await piClient.setVisualizationState({ sessionId, entryId, refIndex, state });
      useVisualizationStateStore.getState().applyPush(record);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }, [entryId, refIndex, sessionId]);

  const visualization = useVisualizationDocument({
    sessionId,
    directory,
    messageId,
    entryId,
    refIndex,
    path,
    enabled,
    preview: !entryId,
    requestedTitle,
    requestedMode,
    partId,
    quoteBridge: !readOnly,
    lazy: true,
    initialHeight: rememberedVisualizationHeight(partId) ?? DEFAULT_HEIGHT,
    onHeight: handleHeight,
    widgetRecord: entryId ? widgetRecord : null,
    widgetLoaded: entryId ? stateEntry.loaded : true,
    onWidgetStateWrite: readOnly ? undefined : writeWidgetState,
    onFollowUp: readOnly ? undefined : async (request) => (await followUp.request(request)) === 'sent',
    tweakPreview,
    onTweakRegister: handleTweakRegister,
    onTweakUpdate: handleTweakUpdate,
    onTweakDispose: handleTweakDispose,
    frameRef,
    containerRef,
  });
  const resolvedMode = visualization.response?.mode ?? requestedMode ?? 'regular';
  const wide = widthChoice?.key === partId ? widthChoice.wide : resolvedMode === 'wide';
  const wideCanvas = wide && visualization.phase === 'ready';
  useVisualizationWideMode(containerRef, wideCanvas);

  const title = fileTitle(visualization.response?.title ?? requestedTitle, path) || t('chat.visualize.untitled');
  const applyTweak = React.useCallback(() => {
    const diffs = computeTweakDiff(tweakGroups.filter((group) => group.visible), tweakEdits);
    if (diffs.length === 0) return;
    const formatted = formatTweakDiffPrompt(title, tweakEntry?.activeVariant ?? null, diffs);
    const context: JsonValue = JSON.parse(JSON.stringify(formatted.context));
    const displayText = t(diffs.length === 1 ? 'chat.visualize.tweak.appliedSummary.one' : 'chat.visualize.tweak.appliedSummary', { count: diffs.length, title });
    return followUp.request({ prompt: formatted.prompt, title: t('chat.visualize.tweak.confirmTitle', { title }), context, displayText });
  }, [followUp, t, title, tweakEntry?.activeVariant, tweakEdits, tweakGroups]);
  const ready = visualization.phase === 'ready';
  const toolbarId = `viz-toolbar-${partId}`;
  const provided = React.useMemo(() => (
    ready && visualization.response && visualization.shell && visualization.srcDoc
      ? {
        response: visualization.response,
        shell: visualization.shell,
        srcDoc: visualization.srcDoc,
        nonce: visualization.nonce,
      }
      : null
  ), [ready, visualization.response, visualization.shell, visualization.srcDoc, visualization.nonce]);

  const handleDownload = React.useCallback(async () => {
    if (!provided || downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloading(true);
    try {
      let needsNetwork = false;
      const { visualizeOfflineOnly, visualizeOfflineOnlyLocked } = useUIStore.getState();
      const html = await buildSelfContainedExportDocument({
        offlineOnly: provided.response.offlineOnly || visualizeOfflineOnly || visualizeOfflineOnlyLocked,
        onNetworkRequired: () => { needsNetwork = true; },
        html: provided.response.html,
        title: provided.response.title,
        theme: visualization.theme,
        shell: provided.shell,
        version: provided.response.vizAssetsVersion,
      });
      await saveFile(new File([html], visualizationFileName(provided.response.title), { type: 'text/html' }));
      if (needsNetwork) toast.warning(t('chat.visualize.downloadNeedsNetwork'));
    } catch {
      toast.error(t('chat.visualize.downloadFailed'));
    } finally {
      downloadingRef.current = false;
      setDownloading(false);
    }
  }, [provided, t, visualization.theme]);

  const noticeMessage = visualization.notice?.status === 'missing'
    ? t('chat.visualize.missing')
    : visualization.notice?.status === 'invalid'
      ? t('chat.visualize.invalid')
      : visualization.notice?.status === 'disabled'
        ? t('chat.visualize.disabled')
        : null;
  const failureMessage = visualization.handshakeFailed
    ? t('chat.visualize.handshakeFailed')
    : t('chat.visualize.failed');
  const hiddenImages = visualization.response?.hiddenImages?.length ?? 0;

  return (
    <div
      ref={containerRef}
      className={cn('viz-container group/viz relative my-2', wideCanvas && 'viz-wide-container')}
      data-visualization-frame=""
      data-visualization-phase={visualization.phase}
      data-html-render={readOnly ? undefined : partId}
    >
      <div data-visualization-toolbar-row="" className="group/toolbar mb-1 flex h-8 items-center justify-end">
        {ready ? (
          <VisualizationActions
            id={toolbarId}
            wide={wide}
            onToggleWide={() => setWidthChoice({ key: partId, wide: !wide })}
            onOpenSource={() => setSourceOpen(true)}
            onOpenFullscreen={() => setFullscreen(true)}
            onDownload={() => { void handleDownload(); }}
            downloading={downloading}
            tweak={(
              <TweakPanel
                groups={tweakGroups}
                edits={tweakEdits}
                comparingOriginal={comparingOriginal}
                readOnly={readOnly}
                onChange={handleTweakChange}
                onToggleCompare={setComparingOriginal}
                onReset={handleTweakReset}
                onApply={applyTweak}
              />
            )}
          />
        ) : null}
      </div>
      <div
        data-visualization-viewport=""
        className="relative w-full"
        style={{ height: visualization.phase === 'notice' || visualization.phase === 'error' ? undefined : visualization.height }}
      >
        {visualization.srcDoc && visualization.phase !== 'notice' && visualization.phase !== 'error' ? (
          <iframe
            key={visualization.frameKey}
            ref={frameRef}
            title={title}
            srcDoc={visualization.srcDoc}
            sandbox="allow-scripts allow-forms"
            className={cn('block size-full border-0 bg-transparent transition-opacity duration-150', ready ? 'opacity-100' : 'opacity-0')}
            onPointerEnter={() => visualization.postPointer(true)}
            onPointerLeave={() => visualization.postPointer(false)}
          />
        ) : null}
        {visualization.phase === 'loading' || visualization.phase === 'waiting' ? (
          <VisualizationSkeleton label={t('chat.visualize.loading')} />
        ) : null}
        {visualization.phase === 'notice' || visualization.phase === 'error' ? (
          <div className="flex flex-col gap-2 rounded-xl border border-edge bg-card p-4" role="status">
            <div className="flex items-start gap-2">
              <Icon name="information" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="typography-meta text-foreground">{noticeMessage ?? failureMessage}</p>
                {visualization.errorMessage ? (
                  <p className="mt-1 break-words typography-micro text-muted-foreground" dir="ltr">{visualization.errorMessage}</p>
                ) : null}

              </div>
            </div>
            {visualization.phase === 'error' ? (
              <div>
                <Button variant="outline" size="sm" onClick={visualization.retry}>
                  {t('chat.visualize.retry')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {ready && hiddenImages > 0 ? (
        <p className="mt-1 typography-micro text-muted-foreground">
          {t(hiddenImages === 1 ? 'chat.visualize.hiddenImages.one' : 'chat.visualize.hiddenImages', { count: hiddenImages })}
        </p>
      ) : null}
      {readOnly ? null : (
        <TextSelectionMenu
          containerRef={containerRef}
          readingKey={messageId}
          canReadAloud={showMessageTTSButtons}
          frameSelections
        />
      )}
      <FollowUpConfirmDialog
        open={followUp.draft !== null}
        title={followUp.draft?.title ?? ''}
        prompt={followUp.draft?.prompt ?? ''}
        contextBytes={followUp.draft?.contextBytes ?? 0}
        sending={followUp.sending}
        onPromptChange={followUp.editPrompt}
        onConfirm={() => { void followUp.confirm().then((result) => { if (result === 'failed') toast.error(t('chat.visualize.followUp.failed')); }); }}
        onCancel={followUp.cancel}
      />
      <Dialog open={fullscreen} onOpenChange={setFullscreen}>
        <DialogContent className="max-w-[min(72rem,100%)] gap-0 overflow-hidden bg-background p-0">
          <DialogTitle className="px-5 py-4 pe-12">
            <span dir="auto" className="block truncate">{title}</span>
          </DialogTitle>
          {fullscreen && provided ? (
            <VisualizationMirror
              provided={provided}
              sessionId={sessionId}
              directory={directory}
              messageId={messageId}
              entryId={entryId}
              refIndex={refIndex}
              path={path}
              title={title}
              widgetRecord={widgetRecord}
              widgetLoaded={stateEntry.loaded}
              tweakPreview={tweakPreview}
              onWidgetStateWrite={readOnly ? undefined : writeWidgetState}
              onFollowUp={readOnly ? undefined : async (request) => (await followUp.request(request)) === 'sent'}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={sourceOpen} onOpenChange={setSourceOpen}>
        <DialogContent className="max-w-[min(72rem,100%)] gap-0 overflow-hidden bg-background p-0">
          <DialogTitle className="truncate px-5 py-4 pe-12">{t('chat.visualize.source')}</DialogTitle>
          <div className="flex min-h-0 flex-col gap-2 px-5 pb-5">
            <p className="break-all typography-micro text-muted-foreground" dir="ltr">{visualization.response?.sourcePath ?? path}</p>
            <pre className="max-h-[60vh] overflow-auto rounded-lg border border-edge bg-card p-3 typography-micro" dir="ltr">
              <code>{visualization.response?.html ?? ''}</code>
            </pre>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
