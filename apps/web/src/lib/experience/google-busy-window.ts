import type { GoogleBusyWindow } from "@niho-experience/google-calendar";

const DAY_MS = 86_400_000;

/**
 * Three months of history and one year of upcoming Google busy time, including long months and leap years. The core (yesterday to 90
 * days ahead, what can be booked) has to be read for bookings to stay open; the rest only widens what the host sees and can sell.
 */
export function googleBusyWindow(now: Date | number = Date.now()): GoogleBusyWindow {
  const nowMs = typeof now === "number" ? now : now.getTime();
  if (!Number.isFinite(nowMs)) throw new TypeError("Invalid Google busy window time");
  const at = (days: number) => new Date(nowMs + days * DAY_MS).toISOString();
  return { fromUtc: at(-92), coreFromUtc: at(-1), coreToUtc: at(90), toUtc: at(366) };
}
