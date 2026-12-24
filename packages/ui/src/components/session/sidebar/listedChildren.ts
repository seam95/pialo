import { isWorkflowAgentSession } from '@/lib/sessionWorkflowMetadata';
import type { SessionNode } from './types';

const shownAsChildRow = (child: SessionNode): boolean => !child.unlisted && !isWorkflowAgentSession(child.session);

export const listedChildren = (node: SessionNode): readonly SessionNode[] => (
  node.children.some((child) => !shownAsChildRow(child))
    ? node.children.filter(shownAsChildRow)
    : node.children
);
