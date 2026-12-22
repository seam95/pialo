import { toast } from '@/components/ui'
import { getRuntimeKey } from '@/lib/runtime-switch'
import { useMessageQueueStore, type MessageQueueTarget } from '@/stores/messageQueueStore'
import { useGlobalBlockingRequestsStore } from './global-blocking-requests'
import { useGlobalSessionStatusStore } from './global-session-status'
import { compactSession } from './session-actions'

const isSessionReadyForQueuedCompaction = (sessionId: string): boolean => (
  !useGlobalSessionStatusStore.getState().activeSessionIds.has(sessionId)
  && !useGlobalBlockingRequestsStore.getState().bySession.has(sessionId)
)

const reportCompactionError = async (error: unknown, runtimeKey: string): Promise<void> => {
  if (getRuntimeKey() !== runtimeKey) return
  const message = error instanceof Error ? error.message : ''
  if (message && !message.toLowerCase().includes('runtime changed')) {
    toast.error(message)
    return
  }
  const { formatMessage, useI18nStore } = await import('@/lib/i18n')
  if (getRuntimeKey() !== runtimeKey) return
  toast.error(formatMessage(useI18nStore.getState().dictionary, 'chat.chatInput.toast.compactFailed'))
}

export const drainQueuedCompactionForSession = (target: MessageQueueTarget): void => {
  if (target.runtimeKey !== getRuntimeKey()) return
  if (!isSessionReadyForQueuedCompaction(target.sessionId)) return
  const queued = useMessageQueueStore.getState().takeQueuedAction(target, 'compact')
  if (!queued) return
  void compactSession(
    target.sessionId,
    queued.sendConfig ?? null,
    target.directory,
    queued.text.trim() || undefined,
  ).catch((error) => {
    void reportCompactionError(error, target.runtimeKey)
  }).finally(() => {
    useMessageQueueStore.getState().clearSending(target, queued.id)
  })
}
