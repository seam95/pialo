import { expect, test } from 'bun:test'

import { settleOptionalWarmup, terminateWorkerPoolsForTests, warmDiffWorkerRuntime } from './DiffWorkerProvider'

test('an optional warm-up failure is reported instead of escaping', async () => {
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = (...args: Parameters<typeof console.warn>) => {
    warnings.push(args.map(String).join(' '))
  }
  try {
    await settleOptionalWarmup(Promise.reject(new Error('engine unavailable')), 'Chat highlights are unavailable:')
    expect(warnings.join('\n')).toContain('engine unavailable')
  } finally {
    console.warn = originalWarn
  }
})

test('an optional warm-up success stays silent', async () => {
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = (...args: Parameters<typeof console.warn>) => {
    warnings.push(args.map(String).join(' '))
  }
  try {
    await settleOptionalWarmup(Promise.resolve(), 'Chat highlights are unavailable:')
    expect(warnings).toEqual([])
  } finally {
    console.warn = originalWarn
  }
})

test('the idle warm-up creates no diff worker pool', async () => {
  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  const created: unknown[] = []
  const stubWorker = class {
    constructor(...args: unknown[]) { created.push(args) }
    terminate() {}
  }
  Object.defineProperty(globalThis, 'Worker', { value: stubWorker, configurable: true, writable: true })
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    warmDiffWorkerRuntime()
    await Promise.resolve()
    await Promise.resolve()
    expect(created).toHaveLength(0)
  } finally {
    if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker)
    else Reflect.deleteProperty(globalThis, 'Worker')
    console.warn = originalWarn
  }
})

test('terminating the pools resolves when none were created', async () => {
  await terminateWorkerPoolsForTests()
  await terminateWorkerPoolsForTests()
})
