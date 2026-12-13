const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const MONTH_MS = 30 * DAY_MS;
const YEAR_MS = 365 * DAY_MS;

export const formatSessionShortRelativeTime = (
  timestampMs: number,
  nowMs: number = Date.now(),
): string | null => {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return null;
  const diff = Math.max(0, nowMs - timestampMs);

  if (diff < HOUR_MS) {
    return `${Math.max(1, Math.floor(diff / MINUTE_MS))}m`;
  }
  if (diff < DAY_MS) {
    return `${Math.floor(diff / HOUR_MS)}h`;
  }
  if (diff < WEEK_MS) {
    return `${Math.floor(diff / DAY_MS)}d`;
  }
  if (diff < 5 * WEEK_MS) {
    return `${Math.floor(diff / WEEK_MS)}w`;
  }
  if (diff < YEAR_MS) {
    return `${Math.min(11, Math.floor(diff / MONTH_MS))}mo`;
  }
  return `${Math.floor(diff / YEAR_MS)}y`;
};
