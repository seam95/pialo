import * as React from 'react'
import { toast } from 'sonner'

import { ToolbarTooltipButton } from '@/components/ui/action-toolbar'
import { BusyDots } from '@/components/ui/busy-dots'
import { Spinner } from '@/components/ui/spinner'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useHtmlRenderDocument } from '@/hooks/useHtmlRenderDocument'
import { useHtmlRenderTheme } from '@/hooks/useHtmlRenderTheme'
import { usePageWaitingDispatch } from '@/hooks/usePageWaitingDispatch'
import { useRenderPageHtml } from '@/hooks/useRenderPageHtml'
import { useI18n } from '@/lib/i18n'
import type { ToolPart } from '@/lib/pi/model'
import { renderedPage, type RenderedPageAsk } from '@/lib/pi/rendered-page'
import { answerRenderedPage } from '@/lib/renderPageAnswer'
import { cn } from '@/lib/utils'
import { useConfigStore } from '@/stores/useConfigStore'
import { useUIStore } from '@/stores/useUIStore'
import { TextSelectionMenu } from '../TextSelectionMenu'
import { DeclinePageButton } from './DeclinePageButton'
import { PageAskStatus } from './PageAskStatus'
import { UiPageFrame } from './UiPageFrame'
import { usePageDecline } from './usePageDecline'
import { pageBlocksTurn, usePageAsk } from './usePageAsk'
import {
  HTML_RENDER_MIN_HEIGHT,
  buildHtmlRenderDocument,
  clampHtmlRenderHeight,
  htmlRenderFileName,
  type HtmlRenderAnswerState,
  type HtmlRenderSubmission,
} from './htmlRender'
import { saveFile } from './saveFile'

export type RenderedPage = NonNullable<ReturnType<typeof renderedPage>>

const MAX_REMEMBERED_HEIGHTS = 500
const rememberedHeights = new Map<string, number>()

const rememberHeight = (id: string, height: number) => {
  rememberedHeights.delete(id)
  rememberedHeights.set(id, height)
  if (rememberedHeights.size > MAX_REMEMBERED_HEIGHTS) {
    const oldest = rememberedHeights.keys().next().value
    if (oldest !== undefined) rememberedHeights.delete(oldest)
  }
}

const NO_ANSWER: HtmlRenderAnswerState = { waiting: false, answer: null }

interface HtmlRenderDocumentProps {
  partId: string
  html: string
  title: string
  className?: string
  style?: React.CSSProperties
  contained?: boolean
  answerState?: HtmlRenderAnswerState
  onSubmit?: (submission: HtmlRenderSubmission) => Promise<void>
  onDecline?: () => void
  onDeclinePlaced?: (placed: boolean) => void
  onContentHeight?: (height: number) => void
  frameRef?: React.RefObject<HTMLIFrameElement | null>
}

function HtmlRenderDocument({
  partId, html, title, className, style, contained = false, answerState = NO_ANSWER, onSubmit, onDecline, onDeclinePlaced, onContentHeight, frameRef: outerFrameRef,
}: HtmlRenderDocumentProps) {
  const { t } = useI18n()
  const frameRef = React.useRef<HTMLIFrameElement>(null)
  const setFrame = React.useCallback((node: HTMLIFrameElement | null) => {
    frameRef.current = node
    if (outerFrameRef) outerFrameRef.current = node
  }, [outerFrameRef])
  const { srcDoc, shown, theme, handleLoad, postPointer } = useHtmlRenderDocument({
    partId,
    html,
    contained,
    answerState,
    declineLabel: t('chat.htmlRender.decline'),
    frameRef,
    ...(onSubmit && { onSubmit }),
    ...(onDecline && { onDecline }),
    ...(onDeclinePlaced && { onDeclinePlaced }),
    ...(onContentHeight && { onContentHeight }),
  })

  return (
    <iframe
      ref={setFrame}
      title={title}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-forms"
      onLoad={handleLoad}
      onPointerEnter={() => postPointer(true)}
      onPointerLeave={() => postPointer(false)}
      className={className}
      style={{ ...style, colorScheme: theme.appearance, opacity: shown ? undefined : 0 }}
    />
  )
}

function PageSelectionScope({
  messageId, className, style, partId, children,
}: {
  messageId: string
  className?: string
  style?: React.CSSProperties
  partId?: string
  children: React.ReactNode
}) {
  const scopeRef = React.useRef<HTMLDivElement>(null)
  const showMessageTTSButtons = useConfigStore((state) => state.showMessageTTSButtons)
  return (
    <div ref={scopeRef} className={className} style={style} data-html-render={partId}>
      {children}
      <TextSelectionMenu
        containerRef={scopeRef}
        readingKey={messageId}
        canReadAloud={showMessageTTSButtons}
        frameSelections
      />
    </div>
  )
}

interface HtmlRenderFrameProps {
  part: ToolPart
  page: RenderedPage
}

export function HtmlRenderFrame({ part, page }: HtmlRenderFrameProps) {
  const ask = usePageAsk(part, page.ask) ?? page.ask
  return page.ui
    ? <UiPageFrame part={part} source={page.ui} ask={ask} />
    : <HtmlPageFrame part={part} page={page} ask={ask} />
}

function HtmlPageFrame({ part, page, ask }: HtmlRenderFrameProps & { ask: RenderedPageAsk }) {
  const { t } = useI18n()
  const partId = part.id
  const messageId = part.messageID
  const theme = useHtmlRenderTheme()
  const loadedHtml = useRenderPageHtml(part, page.html)
  const pageHtml = loadedHtml ?? page.html
  const [height, setHeight] = React.useState(() => rememberedHeights.get(partId) ?? HTML_RENDER_MIN_HEIGHT)
  const [fullscreen, setFullscreen] = React.useState(false)
  const isMobile = useUIStore((state) => state.isMobile)

  const handleContentHeight = React.useCallback((contentHeight: number) => {
    const next = clampHtmlRenderHeight(contentHeight)
    rememberHeight(partId, next)
    setHeight(next)
  }, [partId])

  const handleDownload = React.useCallback(async () => {
    const fileName = htmlRenderFileName(page.title)
    const file = new File([buildHtmlRenderDocument(pageHtml, theme)], fileName, { type: 'text/html' })
    try {
      await saveFile(file)
    } catch {
      toast.error(t('chat.htmlRender.downloadFailed'))
    }
  }, [page.title, pageHtml, t, theme])

  const [sent, setSent] = React.useState<HtmlRenderSubmission | null>(null)
  const [submitting, setSubmitting] = React.useState(false)
  const submitLockRef = React.useRef(false)
  const [decline, sendDecline] = usePageDecline(part.sessionID, part.callID, ask.kind === 'waiting' && ask.later === true)
  const answerState = React.useMemo<HtmlRenderAnswerState>(() => {
    if (ask.kind === 'answered') return { waiting: false, answer: ask.data }
    if (sent) return { waiting: false, answer: sent.data }
    return { waiting: ask.kind === 'waiting' && decline === 'idle', answer: null }
  }, [ask, sent, decline])
  const handleSubmit = React.useCallback(async (submission: HtmlRenderSubmission) => {
    if (submitLockRef.current) return
    submitLockRef.current = true
    setSubmitting(true)
    try {
      const result = await answerRenderedPage({
        sessionId: part.sessionID,
        callId: part.callID,
        later: ask.kind === 'waiting' && ask.later === true,
        summary: submission.summary,
        data: submission.data,
      })
      if (!result.ok) throw new Error(result.error)
      setSent(submission)
    } catch (error) {
      toast.error(t('chat.htmlRender.answerFailed'), { description: error instanceof Error ? error.message : String(error) })
      throw error
    } finally {
      submitLockRef.current = false
      setSubmitting(false)
    }
  }, [ask, part.callID, part.sessionID, t])
  const answeredSummary = ask.kind === 'answered' ? ask.summary : sent?.summary
  const waiting = ask.kind === 'waiting' && answeredSummary === undefined && decline !== 'declined'
  const blocking = waiting && pageBlocksTurn(ask)
  const [declineInPage, setDeclineInPage] = React.useState<boolean | null>(null)
  const declineButton = waiting && declineInPage === false
    ? <DeclinePageButton onDecline={sendDecline} disabled={submitting || decline === 'sending'} />
    : null
  const blockRef = React.useRef<HTMLDivElement>(null)
  usePageWaitingDispatch(blockRef, blocking, height)

  return (
    <div ref={blockRef} className="group/html-render my-2" data-waiting-page={blocking ? partId : undefined}>
      {isMobile ? null : (
        <div className={cn(
          'flex h-6 items-center justify-end gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100',
        )}>
          {loadedHtml === null ? null : (
            <ToolbarTooltipButton label={t('chat.htmlRender.fullscreen')} icon="fullscreen" onClick={() => setFullscreen(true)} />
          )}
          <ToolbarTooltipButton label={t('chat.htmlRender.download')} icon="download" onClick={() => { void handleDownload() }} />
        </div>
      )}
      <PageSelectionScope messageId={messageId} partId={partId} className="relative" style={{ height }}>
        {loadedHtml === null ? (
          <div className="flex h-full items-center justify-center gap-2 typography-meta text-muted-foreground" aria-live="polite">
            <Spinner />
            <span>{t('chat.htmlRender.loading')}<BusyDots /></span>
          </div>
        ) : (
          <HtmlRenderDocument
            partId={partId}
            html={loadedHtml}
            title={page.title}
            className="block size-full border-0 bg-transparent"
            answerState={answerState}
            onSubmit={handleSubmit}
            onDecline={sendDecline}
            onDeclinePlaced={setDeclineInPage}
            onContentHeight={handleContentHeight}
          />
        )}
        {isMobile ? null : (
          <Dialog open={fullscreen} onOpenChange={setFullscreen}>
            <DialogContent className="max-w-[min(72rem,100%)] gap-0 overflow-hidden bg-background p-0">
              <DialogTitle className="truncate px-5 py-4 pe-12">{page.title}</DialogTitle>
              {fullscreen ? (
                <div className="flex min-h-0 flex-col px-5 pb-5">
                  <HtmlRenderDocument
                    partId={partId}
                    html={pageHtml}
                    title={page.title}
                    className="block min-h-0 w-full shrink border-0 bg-transparent"
                    style={{ height }}
                    contained
                    answerState={answerState}
                    onSubmit={handleSubmit}
                    onDecline={sendDecline}
                    onContentHeight={handleContentHeight}
                  />
                  {declineButton ? <div className="mt-2 shrink-0">{declineButton}</div> : null}
                </div>
              ) : null}
            </DialogContent>
          </Dialog>
        )}
      </PageSelectionScope>
      {declineButton ? <div className="mt-2">{declineButton}</div> : null}
      <PageAskStatus ask={decline === 'declined' && ask.kind === 'waiting' ? { kind: 'declined' } : ask} answeredSummary={answeredSummary} />
    </div>
  )
}
