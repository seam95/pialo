import * as React from 'react'

import { useOnDemandComponent } from '@/hooks/useOnDemandComponent'
import { importWithChunkRecovery } from '@/lib/chunkLoadRecovery'
import { loadProgramCheck, needsProgramCheck } from './taggedBlocks'

function onDemand<Props extends object>(load: () => Promise<React.ComponentType<Props>>) {
  let loaded: React.ComponentType<Props> | null = null
  const loadOnce = () => (loaded ? Promise.resolve(loaded) : load().then((component) => {
    loaded = component
    return component
  }))
  function useLoadedComponent(): React.ComponentType<Props> | null {
    const [failed, setFailed] = React.useState(false)
    const requested = useOnDemandComponent(!loaded && !failed, loadOnce, () => setFailed(true))
    return loaded ?? requested
  }
  return Object.assign(useLoadedComponent, { load: () => importWithChunkRecovery(loadOnce, { reloadOnFailure: false }) })
}

export const useUiBlockComponent = onDemand(() => import('./UiBlock').then((module) => module.UiBlock))

export const useReplyUiBlockComponent = onDemand(() => import('./ReplyUiBlock').then((module) => module.ReplyUiBlock))

export function useProgramCheck(text: string): number {
  const [version, rerender] = React.useReducer((count: number) => count + 1, 0)
  React.useEffect(() => {
    if (!needsProgramCheck(text)) return
    let cancelled = false
    void loadProgramCheck().then(() => {
      if (!cancelled) rerender()
    }, () => undefined)
    return () => {
      cancelled = true
    }
  }, [text])
  return version
}
