import { describe, expect, test } from 'bun:test'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { installHookTestDom } from '@/components/session/sidebar/test-utils/testDom'
import { ChildStoreManager } from './child-store'
import { resetGlobalBlockingRequests, setPiPendingDialogs, setPiPendingQuestions } from './global-blocking-requests'
import { useSessionBlockingRequests } from './session-request-hooks'
import { SyncRuntimeContext, type SyncRuntime } from './sync-runtime-context'

const SCOPES = [{ directory: '/workspace', sessionIDs: ['parent'] }]

const runtimeFor = (childStores: ChildStoreManager): SyncRuntime => ({
  childStores,
  // SAFETY: the hook under test reads only childStores; nothing calls the message loader.
  messageLoader: {} as SyncRuntime['messageLoader'],
  runtimeKey: 'test',
  sdk: null,
  currentDirectory: { get: () => '', subscribe: () => () => undefined },
})

describe('useSessionBlockingRequests', () => {
  test('reads a Pi question from the global index even when the directory store is authoritative', async () => {
    const dom = installHookTestDom()
    const childStores = new ChildStoreManager()
    childStores.ensureChild('/workspace', { bootstrap: false }).setState({ status: 'complete' })
    const root = createRoot(dom.container)
    type Capture = { pending: ReturnType<typeof useSessionBlockingRequests> | null }
    const capture: Capture = { pending: null }
    const Harness = () => {
      capture.pending = useSessionBlockingRequests(SCOPES)
      return null
    }
    try {
      await act(async () => root.render(
        <SyncRuntimeContext.Provider value={runtimeFor(childStores)}>
          <Harness />
        </SyncRuntimeContext.Provider>,
      ))
      expect(capture.pending).toEqual({ hasPermission: false, hasForm: false })

      await act(async () => setPiPendingQuestions('parent', '/workspace', [
        { id: 'call-1', sessionID: 'parent', title: 'Delete the file?' },
      ]))
      expect(capture.pending).toEqual({ hasPermission: false, hasForm: true })

      await act(async () => setPiPendingQuestions('parent', '/workspace', []))
      expect(capture.pending).toEqual({ hasPermission: false, hasForm: false })
    } finally {
      await act(async () => root.unmount())
      resetGlobalBlockingRequests()
      dom.restore()
    }
  })
})

  test('counts a pending extension dialog as a blocking request', async () => {
    const dom = installHookTestDom()
    const childStores = new ChildStoreManager()
    childStores.ensureChild('/workspace', { bootstrap: false }).setState({ status: 'complete' })
    const root = createRoot(dom.container)
    type Capture = { pending: ReturnType<typeof useSessionBlockingRequests> | null }
    const capture: Capture = { pending: null }
    const Harness = () => {
      capture.pending = useSessionBlockingRequests(SCOPES)
      return null
    }
    try {
      await act(async () => root.render(
        <SyncRuntimeContext.Provider value={runtimeFor(childStores)}>
          <Harness />
        </SyncRuntimeContext.Provider>,
      ))
      expect(capture.pending).toEqual({ hasPermission: false, hasForm: false })

      await act(async () => setPiPendingDialogs('parent', [{ id: 'dialog-1', sessionID: 'parent' }]))
      expect(capture.pending).toEqual({ hasPermission: false, hasForm: true })

      await act(async () => setPiPendingDialogs('parent', []))
      expect(capture.pending).toEqual({ hasPermission: false, hasForm: false })
    } finally {
      await act(async () => root.unmount())
      resetGlobalBlockingRequests()
      dom.restore()
    }
  })
