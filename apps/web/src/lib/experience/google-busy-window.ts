const DAY_MS = 86_400_000;

/** Keep at least three months of history and one year of upcoming Google busy time, including long months and leap years. */
export function googleBusyWindow(now: Date | number = Date.now()): { fromUtc: string; toUtc: string } {
  const nowMs = typeof now === "number" ? now : now.getTime();
  if (!Number.isFinite(nowMs)) throw new TypeError("Invalid Google busy window time");
  return {
    fromUtc: new Date(nowMs - 92 * DAY_MS).toISOString(),
    toUtc: new Date(nowMs + 366 * DAY_MS).toISOString(),
  };
}
