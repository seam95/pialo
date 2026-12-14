import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import type { UIStore } from './ui/types';
import { createUIStorePersistOptions } from './ui/persistence';
import { createInitialUIState } from './ui/initialState';
import { createAppearanceActions } from './ui/appearanceActions';
import { createWorkspaceActions } from './ui/workspaceActions';
import { createContextTabActions } from './ui/contextTabActions';
import { createNavigationActions } from './ui/navigationActions';
import { createPreferenceActions } from './ui/preferenceActions';
import { createModelActions } from './ui/modelActions';
import { createNotificationActions } from './ui/notificationActions';
import { createAgentActions } from './ui/agentActions';

export type { PendingDiffScope } from './ui/types';
export { clampContextEditorTreeWidth } from './ui/preferences';
export type { MobileKeepScreenAwake } from './ui/types';
export type { FileEditorKeymap } from './ui/types';
export type { LargeTextPasteBehavior } from './ui/types';
export type { ChatWidth } from './ui/types';
export type { ActivityRenderMode } from './ui/types';
export { normalizeContextPanelDirectoryKey } from './ui/contextTabs';
export { DEFAULT_SELECTION_APPROVAL_TEXT } from './ui/preferences';
export { DEFAULT_CODE_FONT_SIZE, DEFAULT_UI_FONT_SIZE, MIN_UI_FONT_SIZE } from './ui/preferences';
export { DEFAULT_CONTEXT_EDITOR_TREE_WIDTH } from './ui/preferences';
export type { ContextPanelMode } from '@/lib/surfaces/modes';

export const useUIStore = create<UIStore>()(
  devtools(
    persist(
      (set, get, store) => ({
        ...createInitialUIState(),
        ...createAppearanceActions(set, get, store),
        ...createWorkspaceActions(set, get, store),
        ...createContextTabActions(set, get, store),
        ...createNavigationActions(set, get, store),
        ...createPreferenceActions(set, get, store),
        ...createModelActions(set, get, store),
        ...createNotificationActions(set, get, store),
        ...createAgentActions(set, get, store),
      }),
      createUIStorePersistOptions(),
    ),
    { name: 'pialo.ui-store' },
  ),
);
