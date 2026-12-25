import type { TrajectoryCell, TrajectoryTurnModel } from './trajectoryTypes';

const cellSearchText = (cell: TrajectoryCell): string => {
  const fields = [
    cell.text,
    cell.toolName,
    cell.toolArgsSummary,
    cell.inputDetail,
    cell.outputDetail,
    cell.resultSummary,
    cell.thinkingDetail,
    cell.errorMessage,
    cell.sourceLabel,
  ];
  return fields.filter((value): value is string => value !== undefined && value.length > 0).join('\n').toLowerCase();
};

export function filterTrajectoryByQuery(
  turns: readonly TrajectoryTurnModel[],
  query: string,
): ReadonlySet<number> | null {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return null;
  const matched = new Set<number>();
  for (const turn of turns) {
    for (const group of turn.groups) {
      for (const cell of group.cells) {
        if (cellSearchText(cell).includes(normalized)) {
          matched.add(cell.index);
        }
      }
    }
  }
  return matched;
}
