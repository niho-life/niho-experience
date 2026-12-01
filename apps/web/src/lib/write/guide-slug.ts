import { writeApi, WriteApiError, type GuideResponse } from "./api";
import type { WriteDraft, WriteGuide } from "./client-types";
import { asciiSlugOf, createSlugFallback } from "./document";

/*
 * 記事の URL（slug）を、最初の公開のときに、題から付け直す（#927）。
 * 新しい記事は、題より先に作る。そのとき付ける URL は ID から作る仮の語（`日付-乱数`）で、これをそのまま公開すると、英語の題で書いた人も
 * `/guides/20261202-9a7b3c1d0000` で公開されてしまい、公開後は変えられない。だから、書き手が URL を直していなければ、公開を押したときに、
 * 題から付け直す。書き手が自分で直した URL は、絶対に変えない。
 */

const AUTO_SLUG = /^(?:draft-)?(\d{4})(\d{2})(\d{2})-([a-f0-9]{12})$/;
const SLUG_MAX = 160;

/**
 * 書き手が直していない、自動で付けた URL か：記事の ID から作る仮の語（`createSlugFallback` の値）と一致する。DB には何も足さない。
 * 旧フォームが、日本語の題などに付けた `draft-日付-乱数` も同じ（既存の記事の URL は書き換えない。公開のときにだけ、付け直す）。
 * 日付は見ない：この語は、画面を開いた時刻（ブラウザーの時計）から作られ、作った日（サーバー）とは日が違うことがあり、乱数の部分が
 * 記事の ID から作られているので、書き手が偶然同じ語を書くことは無い。
 */
export function isAutoGuideSlug(slug: string, id: string): boolean {
  const match = AUTO_SLUG.exec(slug);
  if (!match) return false;
  const [, year, month, day, random] = match;
  const date = new Date(`${year}-${month}-${day}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && createSlugFallback(id, date) === `${year}${month}${day}-${random}`;
}

/** 題から URL を作れるか：ASCII の語が2つ以上、または8字以上。日本語の題や、短すぎる題は作らない。 */
export function titleSlug(title: string): string | null {
  const ascii = asciiSlugOf(title);
  return ascii.split("-").length >= 2 || ascii.length >= 8 ? ascii : null;
}

/**
 * 最初の公開のときの URL。直した URL はそのまま。自動の URL は、題から作れれば題から、作れなければ（日本語の題など）`draft-` を外した
 * `日付-乱数`。
 */
export function publicationSlug(input: { readonly title: string; readonly slug: string; readonly id: string }): string {
  if (!isAutoGuideSlug(input.slug, input.id)) return input.slug;
  return titleSlug(input.title) ?? input.slug.replace(/^draft-/, "");
}

/** 題から作った URL が使われていたときの、末尾に付ける短い語（記事の ID の先頭5字）。 */
export function withIdSuffix(slug: string, id: string): string {
  const short = id.replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 5);
  return `${slug.slice(0, SLUG_MAX - short.length - 1).replace(/-+$/g, "")}-${short}`;
}

export type AssignedSlug =
  | { readonly ok: true; readonly guide: WriteGuide }
  /** `taken`：2回とも別の記事の URL と重なった。`conflict`：別の画面が先に更新した。`failed`：通信・権限など。 */
  | { readonly ok: false; readonly reason: "taken" | "conflict" | "failed" };

/**
 * 保存ずみの下書き（`revision`）の URL を `slug` に替える。使われていたら、末尾に短い語を付けて1回だけやり直す。それでもだめなら `taken`。
 * 保存の待ち行列は通さない（待ち行列は、断りを「別の画面が先に更新した」と受け取り、下書きを止めてしまう）。
 */
export async function assignPublicationSlug(input: {
  readonly guide: Pick<WriteGuide, "id">;
  readonly draft: WriteDraft;
  readonly revision: number;
  readonly slug: string;
  readonly api?: typeof writeApi;
}): Promise<AssignedSlug> {
  const api = input.api ?? writeApi;
  const send = (slug: string) => api<GuideResponse>(`/write/api/guides/${encodeURIComponent(input.guide.id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...input.draft, slug, expectedRevision: input.revision }),
  });
  for (const slug of [input.slug, withIdSuffix(input.slug, input.guide.id)]) {
    try {
      return { ok: true, guide: (await send(slug)).guide };
    } catch (error) {
      if (error instanceof WriteApiError && error.kind === "conflict") {
        if (error.saveReason === "GUIDE_SLUG_TAKEN") continue;
        return { ok: false, reason: "conflict" };
      }
      return { ok: false, reason: "failed" };
    }
  }
  return { ok: false, reason: "taken" };
}
