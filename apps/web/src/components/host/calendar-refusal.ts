import { windowLabel } from "./add-slot";
import { dateLabel } from "./calendar-ui";

/**
 * 断られた理由を、直すところが分かる文にする（#866）。サーバーは今までどおり `error` を返し、理由が分かるときだけ `reason`
 * を添える。古いサーバー・理由のない断りは、これまでの文のまま（互換）。
 */
export interface RefusalInfo {
  readonly reason?: string;
  readonly with?: { readonly localDate: string; readonly localStartTime: string; readonly durationMinutes: number; readonly sameRule: boolean };
  readonly scope?: string;
  /** 「この日で終わりにする」を断ったとき、それより後で最初に予約・仮押さえがある日。確認が要る予約だけのときは無い。 */
  readonly firstLocalDate?: string;
}

export const PAST_START_TEXT = "この日時は過ぎています。いまより後の日時にしてください。";
export const VERSION_CONFLICT_TEXT = "別の変更が保存されました。入力は残っています。";

/** The refusal body, or null when there is none to read (a 5xx, an empty body, another shape). */
export async function readRefusal(response: Response): Promise<RefusalInfo | null> {
  try {
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const { reason, scope, with: other, firstLocalDate } = body as Record<string, unknown>;
    const found = other && typeof other === "object" ? other as Record<string, unknown> : null;
    return {
      ...(typeof reason === "string" ? { reason } : {}),
      ...(typeof scope === "string" ? { scope } : {}),
      ...(typeof firstLocalDate === "string" ? { firstLocalDate } : {}),
      ...(found && typeof found.localDate === "string" && typeof found.localStartTime === "string" && typeof found.durationMinutes === "number"
        ? { with: { localDate: found.localDate, localStartTime: found.localStartTime, durationMinutes: found.durationMinutes, sameRule: found.sameRule === true } } : {}),
    };
  } catch { return null; }
}

/**
 * `reread`: the screen's data is behind (someone else saved first), so it reads again. A refusal for an overlap or a booking says
 * what is wrong with the input, which stays as it is, and needs no new read.
 */
export function refusalText(action: unknown, status: number, info: RefusalInfo | null): { message: string; reread: boolean } {
  if (status === 409) {
    if (info?.reason === "OVERLAP" && info.with) {
      if (info.with.sameRule) return { message: "この繰り返しの開催どうしが重なっています。所要時間を短くするか、繰り返しを変えてください。", reread: false };
      const other = `${dateLabel(info.with.localDate)} ${windowLabel(info.with.localStartTime, info.with.durationMinutes)} の開催`;
      if (action === "setSalesState") return { message: `${other}と重なっているため、受付を再開できません。この回の日時を変えるか、重なる開催を休止してください。`, reread: false };
      return { message: `${other}と重なっています。${action === "rescheduleOccurrence" ? "日時" : "時刻か日付"}を変えてください。`, reread: false };
    }
    if (info?.reason === "HAS_RESERVATIONS" && info.scope === "AFTER_END") {
      return { message: info.firstLocalDate ? `${dateLabel(info.firstLocalDate)} に予約があるため、この日で終わりにできません。予約のある日より後を終了日にしてください。` : "確認が要る予約があるため、この日で終わりにできません。予約の画面で確かめてください。", reread: false };
    }
    if (info?.reason === "HAS_RESERVATIONS") {
      return { message: info.scope === "OCCURRENCE" ? "予約があるため、この回の日時は変えられません。" : "予約があるため、この繰り返しは変えられません。", reread: false };
    }
    return { message: VERSION_CONFLICT_TEXT, reread: true };
  }
  if (status === 403) return { message: "このカレンダーは変更できません。", reread: false };
  if (info?.reason === "PAST_START") return { message: PAST_START_TEXT, reread: false };
  return { message: "入力を確認してください。", reread: false };
}
