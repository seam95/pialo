import type { RequestInspectTarget } from './contextInspectorModel';

export type ContextRequestTabProps = {
  sessionId: string | null;
  directory: string | null;
  isWideLayout: boolean;
  stepId: string | null;
  pendingFocus: RequestInspectTarget | null;
  onStepChange: (stepId: string) => void;
  onFocusConsumed: () => void;
};

export const ContextRequestTab: React.FC<ContextRequestTabProps> = () => null;
