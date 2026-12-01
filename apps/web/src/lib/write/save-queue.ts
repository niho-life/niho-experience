import { WriteApiError, writeApi, type GuideResponse } from "./api";
import { WriteAutosaveQueue, type AutosaveState } from "./autosave";
import type { WriteDraft, WriteGuide } from "./client-types";

const canonicalJson = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
  : item);

/** 返事が来て、保存されていないと分かる断り（4xx）。通信が切れた・時間切れ・5xx は、保存されたかどうかが分からない。 */
function surelyNotSaved(error: unknown): boolean {
  return error instanceof WriteApiError && error.kind !== "unavailable";
}

type Request = <T>(path: string, init?: RequestInit) => Promise<T>;
type SaveDraft = (draft: WriteDraft, expectedRevision: number) => Promise<{ readonly revision: number }>;

/**
 * 保存の待ち行列。別の画面との競合のあとに「自分の入力を残す」を選ぶと、最新の版を起点に作り直す（#870）。
 *
 * `saved` は、サーバーにある内容。書いて消して元に戻したときのように、保存済みと同じ内容は送らない（版を進めない、#923）。
 * ただし、送ったあとで返事が分からない（通信が切れた・時間切れ）ときは、サーバーに何があるかが分からない。そのあいだは「分からない」
 * として、どんな内容でも送る（元に戻した文を、「保存済み」と出したまま、送らずに捨てない）。サーバーが先に保存していれば、
 * 古い版の送り直しは競合になり、いまの競合の画面に乗る。
 */
export function createWriteSaveQueue(
  articleId: string,
  draft: WriteDraft,
  saved: WriteDraft | null,
  revision: number,
  onGuide: (guide: WriteGuide) => void,
  onState: (state: AutosaveState) => void,
  request: Request = writeApi,
  saveDraft?: SaveDraft,
) {
  let onServer: string | null = saved ? canonicalJson(saved) : null;
  return new WriteAutosaveQueue(draft, revision, async (latest, expectedRevision) => {
    const next = canonicalJson(latest);
    if (next === onServer) return { revision: expectedRevision };
    const before = onServer;
    onServer = null;
    let result: { readonly revision: number };
    try {
      if (saveDraft) result = await saveDraft(latest, expectedRevision);
      else {
        const response = await request<GuideResponse>(`/write/api/guides/${encodeURIComponent(articleId)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...latest, expectedRevision }),
        });
        onGuide(response.guide);
        result = { revision: response.guide.revision };
      }
    } catch (error) {
      if (surelyNotSaved(error)) onServer = before;
      throw error;
    }
    onServer = next;
    return result;
  }, onState);
}
