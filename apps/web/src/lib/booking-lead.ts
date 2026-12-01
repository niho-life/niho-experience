/**
 * 予約を締め切るのが、開始の何時間前か（#886）。提供者の予約締切は商品の設定なので、公開されている開催の全部が同じ時間のときだけ言える。
 * 昼と夜で締切が違う・締切が無い（開始と同じ）回がある・時刻が分からない回がある、のどれかなら言わない（null）。
 */
type Sitting = { readonly startAt: string; readonly bookingClosesAt: string | null };

const HOUR = 3_600_000;

export function bookingLeadHours(sittings: readonly Sitting[]): number | null {
  if (!sittings.length) return null;
  const leads = sittings.map((sitting) => {
    if (sitting.bookingClosesAt === null) return null;
    const lead = (Date.parse(sitting.startAt) - Date.parse(sitting.bookingClosesAt)) / HOUR;
    return Number.isFinite(lead) && lead > 0 ? Math.round(lead * 100) / 100 : null;
  });
  if (leads.some((lead) => lead === null)) return null;
  return leads.every((lead) => lead === leads[0]) ? leads[0]! : null;
}

/** 「48時間」「1 hour」「30分」「30 minutes」。60分に満たなければ分、1のときは単数。 */
export function leadLabel(hours: number, locale: "en" | "ja"): string {
  const minutes = Math.round(hours * 60);
  if (minutes % 60 === 0) {
    const whole = minutes / 60;
    return locale === "ja" ? `${whole}時間` : `${whole} ${whole === 1 ? "hour" : "hours"}`;
  }
  return locale === "ja" ? `${minutes}分` : `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}
