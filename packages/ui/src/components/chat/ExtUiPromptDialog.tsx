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

const DialogBody: React.FC<{ dialog: ExtUiDialogRequest }> = ({ dialog }) => {
  const { t } = useI18n()
  const [text, setText] = React.useState(dialog.kind === 'input' ? '' : dialog.kind === 'editor' ? dialog.prefill ?? '' : '')
  const [responding, setResponding] = React.useState(false)
  const input = dialog.purpose === 'approval' ? toolInputText(dialog) : null

  const settle = React.useCallback(async (value: string | boolean | null) => {
    if (responding) return
    setResponding(true)
    try {
      await respondExtUiDialog(dialog, value)
    } finally {
      setResponding(false)
    }
  }, [dialog, responding])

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
  if (dialog) return <DialogBody dialog={dialog} />
  return null
}
