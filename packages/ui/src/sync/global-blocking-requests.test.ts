import { afterEach, expect, test } from 'bun:test'

import { resetGlobalBlockingRequests, setPiPendingDialogs, useGlobalBlockingRequestsStore } from './global-blocking-requests'

afterEach(() => {
  resetGlobalBlockingRequests()
})

test('indexes pending extension dialogs so background sessions look blocked', () => {
  setPiPendingDialogs('ses_1', [{ id: 'dialog-1', sessionID: 'ses_1' }])

  expect(useGlobalBlockingRequestsStore.getState().bySession.get('ses_1')?.dialogs).toEqual([
    { id: 'dialog-1', sessionID: 'ses_1' },
  ])

  setPiPendingDialogs('ses_1', [])
  expect(useGlobalBlockingRequestsStore.getState().bySession.get('ses_1')).toBeUndefined()
})
