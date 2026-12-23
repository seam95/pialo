import React from 'react'
import type { ExtUiDialogRequest } from '@pialo/contracts'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  respondExtUiDialog,
  usePiEcosystemStore,
} from '@/sync/pi-ecosystem-actions'

interface ExtUiPromptDialogProps {
  sessionId: string | null
}

const toolInputText = (dialog: ExtUiDialogRequest): string | null => {
  if (!('anchor' in dialog) || !dialog.anchor?.toolInput) return null
  try {
    return JSON.stringify(dialog.anchor.toolInput, null, 2)
  } catch {
    return null
  }
}

const DENY_OPTION_PATTERN = /^(deny|reject|decline|cancel|block|no)\b|^(拒绝|取消|否)/i

const canAttachDenialReason = (dialog: ExtUiDialogRequest): boolean => (
  dialog.purpose === 'approval' && (dialog.kind === 'select' || dialog.kind === 'confirm')
)

const isDenialReply = (dialog: ExtUiDialogRequest, value: string | boolean | null): boolean => {
  if (value === null) return true
  if (dialog.kind === 'confirm') return value === false
  if (dialog.kind === 'select' && dialog.purpose === 'approval' && value !== true && value !== false && dialog.options.length > 1) {
    if (dialog.options.some((option) => DENY_OPTION_PATTERN.test(option))) {
      return DENY_OPTION_PATTERN.test(value)
    }
    return value === dialog.options[dialog.options.length - 1]
  }
  return false
}

const DialogBody: React.FC<{ dialog: ExtUiDialogRequest }> = ({ dialog }) => {
  const { t } = useI18n()
  const [text, setText] = React.useState(dialog.kind === 'input' ? '' : dialog.kind === 'editor' ? dialog.prefill ?? '' : '')
  const [responding, setResponding] = React.useState(false)
  const [reasonOpen, setReasonOpen] = React.useState(false)
  const [denyReason, setDenyReason] = React.useState('')
  const input = dialog.purpose === 'approval' ? toolInputText(dialog) : null
  const supportsDenialReason = canAttachDenialReason(dialog)

  const settle = React.useCallback(async (value: string | boolean | null) => {
    if (responding) return
    setResponding(true)
    try {
      const reason = supportsDenialReason && isDenialReply(dialog, value) ? denyReason : undefined
      await respondExtUiDialog(dialog, value, reason)
    } catch (error) {
      console.warn('[ext-ui] failed to reply to dialog:', error)
    } finally {
      setResponding(false)
    }
  }, [denyReason, dialog, responding, supportsDenialReason])

  React.useEffect(() => {
    setText(dialog.kind === 'editor' ? dialog.prefill ?? '' : '')
  }, [dialog])

  return (
    <Dialog open onOpenChange={(open: boolean) => { if (!open) void settle(null) }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{dialog.title}</DialogTitle>
          {dialog.kind === 'confirm' ? (
            <DialogDescription className="whitespace-pre-line">{dialog.message}</DialogDescription>
          ) : null}
          {dialog.kind === 'select' && dialog.purpose === 'approval' && dialog.anchor?.toolCallId ? (
            <DialogDescription>{t('chat.permissionCard.title')}</DialogDescription>
          ) : null}
          {dialog.kind === 'select' && dialog.purpose !== 'approval' && dialog.message ? (
            <DialogDescription className="whitespace-pre-line">{dialog.message}</DialogDescription>
          ) : null}
        </DialogHeader>
        {input && dialog.purpose === 'approval' ? (
          <pre dir="ltr" className="max-h-60 overflow-auto rounded-pialo-sm bg-muted/30 p-2 typography-code text-muted-foreground">
            {input}
          </pre>
        ) : null}
        {supportsDenialReason ? (
          reasonOpen ? (
            <input
              type="text"
              value={denyReason}
              disabled={responding}
              aria-label={t('chat.approvalDialog.reasonLabel')}
              placeholder={t('chat.approvalDialog.reasonPlaceholder')}
              onChange={(event) => setDenyReason(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                  event.preventDefault()
                  event.stopPropagation()
                  event.nativeEvent.stopPropagation()
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  event.nativeEvent.stopPropagation()
                  setDenyReason('')
                  event.currentTarget.blur()
                }
              }}
              className={cn(
                'w-full rounded-pialo-sm border border-border bg-transparent px-2 py-1.5',
                'typography-meta text-foreground outline-none focus:border-primary',
              )}
            />
          ) : (
            <button
              type="button"
              disabled={responding}
              onClick={() => setReasonOpen(true)}
              className="self-start typography-meta text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
            >
              {t('chat.approvalDialog.addReason')}
            </button>
          )
        ) : null}
        {dialog.kind === 'select' ? (
          <div className="flex flex-col gap-1.5 py-1">
            {dialog.options.map((option, index) => (
              <Button
                key={`${option}:${index}`}
                variant={index === 0 ? 'secondary' : 'ghost'}
                disabled={responding}
                onClick={() => void settle(option)}
                className="justify-start"
              >
                {option}
              </Button>
            ))}
          </div>
        ) : null}
        {dialog.kind === 'confirm' ? (
          <DialogFooter>
            <Button variant="ghost" disabled={responding} onClick={() => void settle(false)}>
              {t('chat.formCard.cancel')}
            </Button>
            <Button variant="default" disabled={responding} onClick={() => void settle(true)}>
              {t('chat.formCard.submit')}
            </Button>
          </DialogFooter>
        ) : null}
        {dialog.kind === 'input' || dialog.kind === 'editor' ? (
          <>
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={dialog.kind === 'input' ? dialog.placeholder : undefined}
              rows={dialog.kind === 'editor' ? 8 : 3}
              className={cn(
                'w-full resize-y rounded-pialo-sm border border-border bg-transparent px-2 py-1.5',
                'typography-meta text-foreground outline-none focus:border-primary',
              )}
            />
            <DialogFooter>
              <Button variant="ghost" disabled={responding} onClick={() => void settle(null)}>
                {t('chat.formCard.cancel')}
              </Button>
              <Button variant="default" disabled={responding} onClick={() => void settle(text)}>
                {t('chat.formCard.submit')}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

export const ExtUiPromptDialog: React.FC<ExtUiPromptDialogProps> = ({ sessionId }) => {
  const dialogs = usePiEcosystemStore((state) => state.dialogs)
  if (!sessionId) return null
  const dialog = [...dialogs.values()].find((candidate) => candidate.sessionId === sessionId)
  if (dialog) return <DialogBody key={dialog.id} dialog={dialog} />
  return null
}
