
import { create } from "zustand"
import { persist } from "zustand/middleware"
import { z } from "zod"
import { createDeferredSafeJSONStorage } from "@/stores/utils/safeStorage"
import { getRuntimeKey } from "@/lib/runtime-switch"

type ModelSelection = { providerId: string; modelId: string }
type ModelEffort = ModelSelection & { variant: string | null }
type LastUsedProvider = { providerID: string; modelID: string }
const modelSelectionSchema = z.object({ providerId: z.string(), modelId: z.string() })
const draftSelectionSchema = z.object({
  providerId: z.string(),
  modelId: z.string(),
  modelPicked: z.boolean(),
  variant: z.string().nullable().optional(),
  inheritedVariant: z.string().nullable().optional(),
})
type DraftSelection = z.infer<typeof draftSelectionSchema>
const persistedSelectionSchema = z.object({
  draftSelections: z.array(z.tuple([z.string(), draftSelectionSchema])).optional().catch(undefined),
  sessionModelSelections: z.array(z.tuple([z.string(), modelSelectionSchema])).optional().catch(undefined),
  sessionFollowedModels: z.array(z.tuple([z.string(), z.string()])).optional().catch(undefined),
  lastUsedProvider: z.object({ providerID: z.string(), modelID: z.string() }).nullable().optional().catch(undefined),
})

type SelectionState = {
  draftSelections: Map<string, DraftSelection>
  sessionModelSelections: Map<string, ModelSelection>
  sessionPickedModels: Map<string, ModelSelection>
  sessionFollowedModels: Map<string, string>
  sessionModelEfforts: Map<string, ModelEffort>
  lastUsedProvider: LastUsedProvider | null

  saveDraftSelection: (workDraftId: string, selection: DraftSelection | null) => void
  getDraftSelection: (workDraftId: string) => DraftSelection | null
  saveSessionModelSelection: (sessionId: string, providerId: string, modelId: string) => void
  getSessionModelSelection: (sessionId: string) => { providerId: string; modelId: string } | null
  pickSessionModel: (sessionId: string, providerId: string, modelId: string) => void
  getSessionModelPick: (sessionId: string) => ModelSelection | null
  getSessionModelEffort: (sessionId: string) => ModelEffort | undefined
  setSessionModelEffort: (sessionId: string, providerId: string, modelId: string, variant: string | null | undefined) => void
  captureSessionModelPickSettlement: (sessionId: string, providerId: string, modelId: string, runtimeKey?: string) => () => void
  isSessionModelSwitched: (sessionId: string, model: string) => boolean
  markSessionModelFollowed: (sessionId: string, model: string) => void
  clearSessionSelections: (sessionId: string) => void
}

const MAX_PERSISTED_SESSIONS = 150
const variantSessionKey = (sessionId: string) => JSON.stringify([getRuntimeKey(), sessionId])

export const useSelectionStore = create<SelectionState>()(
  persist(
    (set, get) => ({
      draftSelections: new Map(),
      sessionModelSelections: new Map(),
      sessionPickedModels: new Map(),
      sessionFollowedModels: new Map(),
      sessionModelEfforts: new Map(),
      lastUsedProvider: null,

      saveDraftSelection: (workDraftId, selection) => set((state) => {
        const key = variantSessionKey(workDraftId)
        if (!selection && !state.draftSelections.has(key)) return state
        const draftSelections = new Map(state.draftSelections)
        draftSelections.delete(key)
        if (selection) draftSelections.set(key, selection)
        return { draftSelections }
      }),

      getDraftSelection: (workDraftId) => get().draftSelections.get(variantSessionKey(workDraftId)) ?? null,

      saveSessionModelSelection: (sessionId, providerId, modelId) =>
        set((s) => {
          const map = new Map(s.sessionModelSelections)
          map.delete(sessionId)
          map.set(sessionId, { providerId, modelId })
          return { sessionModelSelections: map, lastUsedProvider: { providerID: providerId, modelID: modelId } }
        }),

      getSessionModelSelection: (sessionId) => get().sessionModelSelections.get(sessionId) ?? null,

      pickSessionModel: (sessionId, providerId, modelId) => set((state) => {
        const sessionPickedModels = new Map(state.sessionPickedModels)
        sessionPickedModels.set(variantSessionKey(sessionId), { providerId, modelId })
        return { sessionPickedModels }
      }),

      getSessionModelPick: (sessionId) => get().sessionPickedModels.get(variantSessionKey(sessionId)) ?? null,

      getSessionModelEffort: (sessionId) => get().sessionModelEfforts.get(variantSessionKey(sessionId)),

      setSessionModelEffort: (sessionId, providerId, modelId, variant) => set((state) => {
        const key = variantSessionKey(sessionId)
        const previous = state.sessionModelEfforts.get(key)
        if (variant === undefined && !previous) return state
        if (previous?.providerId === providerId && previous.modelId === modelId && previous.variant === variant) return state
        const sessionModelEfforts = new Map(state.sessionModelEfforts)
        if (variant === undefined) sessionModelEfforts.delete(key)
        else sessionModelEfforts.set(key, { providerId, modelId, variant })
        return { sessionModelEfforts }
      }),

      captureSessionModelPickSettlement: (sessionId, providerId, modelId, runtimeKey = getRuntimeKey()) => {
        const key = JSON.stringify([runtimeKey, sessionId])
        const pick = get().sessionPickedModels.get(key)
        return () => set((state) => {
          if (!pick || pick.providerId !== providerId || pick.modelId !== modelId
            || state.sessionPickedModels.get(key) !== pick) return state
          const sessionPickedModels = new Map(state.sessionPickedModels)
          sessionPickedModels.delete(key)
          return { sessionPickedModels }
        })
      },

      isSessionModelSwitched: (sessionId, model) => {
        const followed = get().sessionFollowedModels.get(sessionId)
        return followed !== undefined && followed !== model
      },

      markSessionModelFollowed: (sessionId, model) => set((s) => {
        if (s.sessionFollowedModels.get(sessionId) === model) return s
        const followed = new Map(s.sessionFollowedModels)
        followed.delete(sessionId)
        followed.set(sessionId, model)
        return { sessionFollowedModels: followed }
      }),

      clearSessionSelections: (sessionId) => set((state) => {
        const variantKey = variantSessionKey(sessionId)
        if (!state.sessionModelSelections.has(sessionId)
          && !state.sessionPickedModels.has(variantKey)
          && !state.sessionModelEfforts.has(variantKey)
          && !state.sessionFollowedModels.has(sessionId)) return state
        const sessionModelSelections = new Map(state.sessionModelSelections)
        const sessionPickedModels = new Map(state.sessionPickedModels)
        const sessionFollowedModels = new Map(state.sessionFollowedModels)
        sessionModelSelections.delete(sessionId)
        sessionPickedModels.delete(variantKey)
        sessionFollowedModels.delete(sessionId)
        const sessionModelEfforts = new Map(state.sessionModelEfforts)
        sessionModelEfforts.delete(variantKey)
        return { sessionModelSelections, sessionPickedModels, sessionFollowedModels, sessionModelEfforts }
      }),
    }),
    {
      name: "selection-store",
      version: 2,
      storage: createDeferredSafeJSONStorage(),
      partialize: (state) => {
        const models = Array.from(state.sessionModelSelections.entries()).slice(-MAX_PERSISTED_SESSIONS)
        const followedModels = Array.from(state.sessionFollowedModels.entries()).slice(-MAX_PERSISTED_SESSIONS)

        return {
          draftSelections: Array.from(state.draftSelections).slice(-MAX_PERSISTED_SESSIONS),
          sessionModelSelections: models,
          sessionFollowedModels: followedModels,
          lastUsedProvider: state.lastUsedProvider,
        }
      },
      merge: (persistedState, currentState) => {
        const parsed = persistedSelectionSchema.safeParse(persistedState)
        if (!parsed.success) return currentState
        const persisted = parsed.data
        return {
          ...currentState,
          draftSelections: persisted.draftSelections ? new Map(persisted.draftSelections) : currentState.draftSelections,
          lastUsedProvider: persisted?.lastUsedProvider ?? currentState.lastUsedProvider,
          sessionModelSelections: persisted.sessionModelSelections ? new Map(persisted.sessionModelSelections) : currentState.sessionModelSelections,
          sessionFollowedModels: persisted.sessionFollowedModels ? new Map(persisted.sessionFollowedModels) : currentState.sessionFollowedModels,
        }
      },
      migrate: (persistedState) => {
        return persistedState
      }
    }
  )
)
