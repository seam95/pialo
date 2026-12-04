import { useWaitingBlink } from '@/hooks/useDurationTicker'
import { useI18n } from '@/lib/i18n'
import type { RenderedPageAsk } from '@/lib/pi/rendered-page'

const STATUS_KEYS = {
  waiting: 'chat.htmlRender.waiting',
  'answered-in-chat': 'chat.htmlRender.answeredInChat',
  'chat-sent-earlier': 'chat.htmlRender.chatSentEarlier',
  declined: 'chat.htmlRender.declined',
  unanswered: 'chat.htmlRender.unanswered',
  'not-drawn': 'chat.htmlRender.notDrawn',
} as const

function WaitingDot() {
  const blink = useWaitingBlink(true)
  return <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full bg-primary ${blink ?? ''}`} />
}

export function PageAskStatus({ ask, answeredSummary }: { ask: RenderedPageAsk; answeredSummary?: string }) {
  const { t } = useI18n()
  const summary = answeredSummary ?? (ask.kind === 'answered' ? ask.summary : undefined)
  const status = summary !== undefined
    ? t('chat.htmlRender.answered', { summary: summary.trim().replace(/\s*\n\s*/g, ' · ') })
    : ask.kind === 'show' || ask.kind === 'later' || ask.kind === 'answered' ? null : t(STATUS_KEYS[ask.kind])
  if (!status) return null
  const undelivered = 'undelivered' in ask && ask.undelivered
  const waiting = ask.kind === 'waiting' && summary === undefined
  return (
    <div className="mt-1 flex items-center gap-1.5 typography-meta text-muted-foreground" data-html-render-status={ask.kind}>
      {waiting ? <WaitingDot /> : null}
      <span className="min-w-0 truncate" title={status}>{status}</span>
      {undelivered ? <span className="shrink-0">· {t('chat.htmlRender.undelivered')}</span> : null}
    </div>
  )
}
