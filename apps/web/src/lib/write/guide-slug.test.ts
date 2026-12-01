import { describe, expect, it, vi } from "vitest";
import { WriteApiError, type writeApi } from "./api";
import type { WriteDraft } from "./client-types";
import { createSlugFallback } from "./document";
import { assignPublicationSlug, isAutoGuideSlug, publicationSlug, titleSlug, withIdSuffix } from "./guide-slug";
import { blankGuide } from "./new-article";

const ID = "9a7b3c1d-0000-4000-8000-000000000927";
const OTHER_ID = "5e5e5e5e-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-02T01:00:00.000Z");
const AUTO = createSlugFallback(ID, NOW); // 20261202-9a7b3c1d0000
const OLD_AUTO = `draft-${AUTO}`;

describe("自動で付けた URL か（書き手が直していないもの、#927）", () => {
  it("記事の ID から作る仮の語（`createSlugFallback` の値）と、旧フォームの `draft-` つきの語は、自動", () => {
    expect(AUTO).toBe("20261202-9a7b3c1d0000");
    expect(isAutoGuideSlug(AUTO, ID)).toBe(true);
    expect(isAutoGuideSlug(OLD_AUTO, ID)).toBe(true);
    expect(blankGuide({ id: ID, subject: { kind: "WRITER" }, language: "en", now: NOW }).slug).toBe(AUTO);
  });

  it("日付はブラウザーの時計の日で、作った日と違ってもよい（同じ ID の乱数の部分が合えば自動）", () => {
    expect(isAutoGuideSlug(createSlugFallback(ID, new Date("2026-12-01T23:59:00.000Z")), ID)).toBe(true);
    expect(isAutoGuideSlug(createSlugFallback(ID, new Date("2031-01-31T00:00:00.000Z")), ID)).toBe(true);
  });

  it("書き手が直した URL・題から付けた URL・ほかの記事の仮の語は、自動ではない", () => {
    for (const slug of ["a-slow-kamakura-morning", "kamakura", "20261202", "20261202-9a7b3c1d0001", "20261202-9a7b3c1d00000", "x20261202-9a7b3c1d0000", `${AUTO}-2`, "draft-a-slow-morning", createSlugFallback(OTHER_ID, NOW)]) {
      expect(isAutoGuideSlug(slug, ID), slug).toBe(false);
    }
    expect(isAutoGuideSlug("20261345-9a7b3c1d0000", ID)).toBe(false);
  });

  it("ID が UUID でなく、乱数の部分が12字に満たない記事は、自動と見なさない（直した URL を変えない側に倒す）", () => {
    expect(isAutoGuideSlug("20261202-ade", "ja-guide")).toBe(false);
  });
});

describe("題から作る URL（#927）", () => {
  it("ASCII の語が2つ以上、または8字以上なら作る", () => {
    expect(titleSlug("A slow Kamakura morning")).toBe("a-slow-kamakura-morning");
    expect(titleSlug("Tea walk")).toBe("tea-walk");
    expect(titleSlug("Kamakura")).toBe("kamakura");
    expect(titleSlug("Café au lait!")).toBe("cafe-au-lait");
    expect(titleSlug("鎌倉 tea walk")).toBe("tea-walk");
  });

  it("日本語の題・短すぎる題は作らない", () => {
    for (const title of ["雨の日の鎌倉", "Hi", "Tea 茶", "鎌倉 A", "", "   ", "!!!"]) expect(titleSlug(title), title).toBeNull();
  });

  it("長い題は160字までで、末尾が - で終わらない", () => {
    const slug = titleSlug(`${"word ".repeat(60)}end`)!;
    expect(slug.length).toBeLessThanOrEqual(160);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("最初の公開のときの URL（#927）", () => {
  it("英語の題：自動の URL は、題から付け直す", () => {
    expect(publicationSlug({ title: "A slow Kamakura morning", slug: AUTO, id: ID })).toBe("a-slow-kamakura-morning");
    expect(publicationSlug({ title: "A slow Kamakura morning", slug: OLD_AUTO, id: ID })).toBe("a-slow-kamakura-morning");
  });

  it("日本語の題など、題から作れない：`draft-` の無い 日付-乱数（仮の語のままなら、そのまま）", () => {
    expect(publicationSlug({ title: "雨の日の鎌倉", slug: AUTO, id: ID })).toBe(AUTO);
    expect(publicationSlug({ title: "雨の日の鎌倉", slug: OLD_AUTO, id: ID })).toBe(AUTO);
    expect(publicationSlug({ title: "", slug: AUTO, id: ID })).toBe(AUTO);
  });

  it("書き手が自分で直した URL は、絶対に変えない（題が英語でも）", () => {
    for (const slug of ["my-own-address", "kamakura-2026", "a-slow-kamakura-morning", "x"]) {
      expect(publicationSlug({ title: "A slow Kamakura morning", slug, id: ID })).toBe(slug);
      expect(publicationSlug({ title: "雨の日の鎌倉", slug, id: ID })).toBe(slug);
    }
  });

  it("使われていたときの末尾の語は、記事の ID の先頭5字。160字を超えない", () => {
    expect(withIdSuffix("a-slow-kamakura-morning", ID)).toBe("a-slow-kamakura-morning-9a7b3");
    const long = withIdSuffix("a".repeat(160), ID);
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith("-9a7b3")).toBe(true);
    expect(long).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });
});

describe("URL を保存する（#927）", () => {
  const draft: WriteDraft = { slug: AUTO, title: "A slow Kamakura morning", description: "", categorySlug: "local-life", content: { markdown: "## a\n\nb", language: "en" }, cover: null, draftProductLinks: [] };
  const savedGuide = (slug: string) => ({ guide: { ...blankGuide({ id: ID, subject: { kind: "WRITER" }, language: "en", now: NOW }), slug, revision: 5 } });
  const asApi = (fn: (path: string, init?: RequestInit) => Promise<unknown>) => vi.fn(fn) as unknown as typeof writeApi & ReturnType<typeof vi.fn>;
  const input = { guide: { id: ID }, draft, revision: 4, slug: "a-slow-kamakura-morning" };
  const taken = () => new WriteApiError("conflict", 409, undefined, "GUIDE_SLUG_TAKEN");

  it("題から作った URL を、下書きの全体と、読んだ版で送る。通れば、その記事を返す", async () => {
    const api = asApi(async () => savedGuide("a-slow-kamakura-morning"));
    const result = await assignPublicationSlug({ ...input, api });
    expect(result).toMatchObject({ ok: true, guide: { slug: "a-slow-kamakura-morning", revision: 5 } });
    const [path, init] = api.mock.calls[0] as [string, RequestInit];
    expect(path).toBe(`/write/api/guides/${ID}`);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ ...draft, slug: "a-slow-kamakura-morning", expectedRevision: 4 });
  });

  it("使われていたら、末尾に短い語を付けて1回だけやり直す（同じ版で）", async () => {
    const api = asApi(async (_path, init) => {
      if (JSON.parse(init?.body as string).slug === "a-slow-kamakura-morning") throw taken();
      return savedGuide("a-slow-kamakura-morning-9a7b3");
    });
    const result = await assignPublicationSlug({ ...input, api });
    expect(result).toMatchObject({ ok: true, guide: { slug: "a-slow-kamakura-morning-9a7b3" } });
    expect(api.mock.calls.map((call) => JSON.parse((call[1] as RequestInit).body as string))).toEqual([
      { ...draft, slug: "a-slow-kamakura-morning", expectedRevision: 4 },
      { ...draft, slug: "a-slow-kamakura-morning-9a7b3", expectedRevision: 4 },
    ]);
  });

  it("それでもだめなら（2回とも使われていた）、3回目は送らず、使われていると返す", async () => {
    const api = asApi(async () => { throw taken(); });
    expect(await assignPublicationSlug({ ...input, api })).toEqual({ ok: false, reason: "taken" });
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("別の画面が先に更新した（理由の語の無い 409）はやり直さず conflict。通信・権限は failed", async () => {
    const conflict = asApi(async () => { throw new WriteApiError("conflict", 409); });
    expect(await assignPublicationSlug({ ...input, api: conflict })).toEqual({ ok: false, reason: "conflict" });
    expect(conflict).toHaveBeenCalledTimes(1);
    const locked = asApi(async () => { throw new WriteApiError("conflict", 409, undefined, "GUIDE_LANGUAGE_LOCKED"); });
    expect(await assignPublicationSlug({ ...input, api: locked })).toEqual({ ok: false, reason: "conflict" });
    for (const kind of ["unavailable", "forbidden", "unauthenticated", "invalid"] as const) {
      const failing = asApi(async () => { throw new WriteApiError(kind, 0); });
      expect(await assignPublicationSlug({ ...input, api: failing })).toEqual({ ok: false, reason: "failed" });
      expect(failing).toHaveBeenCalledTimes(1);
    }
  });
});
