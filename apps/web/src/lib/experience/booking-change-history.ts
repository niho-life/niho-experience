import type { BookingChangeHistoryEntry } from "@niho-experience/experience-store";

const changedByLabel = { GUEST: "予約者", HOST: "ホスト", SUPPORT: "NIHOサポート" } as const;
const bookingDate = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
});

export function bookingChangeHistoryText(change: BookingChangeHistoryEntry): string {
  const from = bookingDate.format(new Date(change.fromStartUtc));
  const to = bookingDate.format(new Date(change.toStartUtc));
  return `日時変更（${changedByLabel[change.changedBy]}） ${from} → ${to}`;
}
