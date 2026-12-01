import { describe, expect, it, vi } from "vitest";
import { WriteApiError, type writeApi } from "./api";
import { WriteAutosaveQueue } from "./autosave";
import type { WriteDraft, WriteGuide } from "./client-types";
import { blankGuide, chooseNewSubject, createNewArticle, draftHasInput, experienceLinkFor, guideSaver, isUnsavedGuide, newArticleId, startNewGuide } from "./new-article";

const ID = "9a7b3c1d-0000-4000-8000-000000000927";
const NOW = new Date("2026-12-02T01:00:00.000Z");
const HOST = { kind: "PROVIDER", providerId: "provider-a" } as const;
const guide = blankGuide({ id: ID, subject: HOST, language: "ja", now: NOW });
const draftOf = (patch: Partial<WriteDraft> = {}): WriteDraft => ({
  slug: guide.slug, title: "", description: "", content: { markdown: "", language: "ja" }, cover: null, draftProductLinks: [], ...patch,
});
const created = (revision: number, patch: Partial<WriteGuide> = {}): WriteGuide => ({ ...guide, revision, ...patch });
type Api = typeof writeApi;
const asApi = (fn: (path: string, init?: RequestInit) => Promise<unknown>) => vi.fn(fn) as unknown as Api & ReturnType<typeof vi.fn>;

describe("空の新しい記事（#927）", () => {
  it("まだ作っていない印（revision 0）。題・本文は空で、言語は渡されたもの。URL は ID から作る語で、題には頼らない", () => {
    expect(isUnsavedGuide(guide)).toBe(true);
    expect(isUnsavedGuide({ revision: 1 })).toBe(false);
    expect(guide).toMatchObject({ id: ID, title: "", description: "", content: { markdown: "", language: "ja" }, status: "DRAFT", revision: 0, draftProductLinks: [] });
    expect(guide.slug).toBe("draft-20261202-9a7b3c1d0000");
    expect(guide.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(blankGuide({ id: ID, subject: HOST, language: "en", now: NOW }).content.language).toBe("en");
  });

  it("画面を開くたびに別の ID（サーバーの値や前の画面の値を使わない）", () => {
    const input = { subject: HOST, language: "ja", products: [], experience: null } as const;
    const first = startNewGuide(input);
    const second = startNewGuide(input);
    expect(first.id).not.toBe(second.id);
    expect(first.slug).not.toBe(second.slug);
    expect(newArticleId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("体験から来たときの関連付けは、同じ持ち主の公開中の体験が選べるときだけ（サーバーが作成のときに結ぶものと同じ）", () => {
    const products = [{ id: "product-a", providerId: "provider-a", slug: "tea-walk" }, { id: "product-b", providerId: "provider-b", slug: "tea-walk" }];
    expect(experienceLinkFor(HOST, products, "tea-walk")).toEqual([{ providerId: "provider-a", productId: "product-a" }]);
    expect(experienceLinkFor(HOST, products, "no-such")).toEqual([]);
    expect(experienceLinkFor(HOST, products, null)).toEqual([]);
    expect(experienceLinkFor({ kind: "WRITER" }, products, "tea-walk")).toEqual([]);
    expect(startNewGuide({ subject: HOST, language: "ja", products, experience: "tea-walk" }).draftProductLinks).toEqual([{ providerId: "provider-a", productId: "product-a" }]);
  });
});

describe("新しい記事の書く名義（#927）", () => {
  const A = { kind: "PROVIDER", providerId: "provider-a" } as const;
  const B = { kind: "PROVIDER", providerId: "provider-b" } as const;
  const W = { kind: "WRITER" } as const;
  const base = { writer: false, hostIds: ["provider-a"], as: null, experienceOwner: null, recent: null } as const;

  it("名義が1つなら、それ。書ける名義が無ければ null", () => {
    expect(chooseNewSubject(base)).toEqual(A);
    expect(chooseNewSubject({ ...base, hostIds: [], writer: true })).toEqual(W);
    expect(chooseNewSubject({ ...base, hostIds: [] })).toBeNull();
  });

  it("`as` があればそれ。その名義で書けない（持っていないホスト・記事ライターでない）なら null で、ほかの名義に黙って替えない", () => {
    const two = { ...base, hostIds: ["provider-a", "provider-b"], writer: true };
    expect(chooseNewSubject({ ...two, as: "provider-b" })).toEqual(B);
    expect(chooseNewSubject({ ...two, as: "writer" })).toEqual(W);
    expect(chooseNewSubject({ ...two, as: "provider-z" })).toBeNull();
    expect(chooseNewSubject({ ...base, as: "writer" })).toBeNull();
  });

  it("`as` が無くて体験から来たときは、その体験を持つホスト（OWNER のホストの中にあるものだけ）", () => {
    const two = { ...base, hostIds: ["provider-a", "provider-b"] };
    expect(chooseNewSubject({ ...two, experienceOwner: "provider-b", recent: A })).toEqual(B);
    expect(chooseNewSubject({ ...two, experienceOwner: "provider-z", recent: B })).toEqual(B);
  });

  it("名義が複数で決め手が無いときは、直前に書いた記事の名義。無ければ最初のホスト（なければ自分の記事）", () => {
    const many = { ...base, hostIds: ["provider-a", "provider-b"], writer: true };
    expect(chooseNewSubject({ ...many, recent: B })).toEqual(B);
    expect(chooseNewSubject({ ...many, recent: W })).toEqual(W);
    expect(chooseNewSubject({ ...many, recent: { kind: "PROVIDER", providerId: "provider-z" } })).toEqual(A);
    expect(chooseNewSubject(many)).toEqual(A);
    expect(chooseNewSubject({ ...many, hostIds: [] , recent: null })).toEqual(W);
  });
});

describe("最初の入力（#927）", () => {
  const start = { draftProductLinks: [] };
  it("言語だけを替えても、空白だけでも、入力ではない", () => {
    expect(draftHasInput(draftOf(), start)).toBe(false);
    expect(draftHasInput(draftOf({ content: { markdown: "", language: "en" } }), start)).toBe(false);
    expect(draftHasInput(draftOf({ title: "   ", description: " ", content: { markdown: " \n ", language: "ja" } }), start)).toBe(false);
  });

  it("題・本文・紹介・カテゴリー・著者・写真・関連する体験のどれかが変われば、入力", () => {
    expect(draftHasInput(draftOf({ title: "雨" }), start)).toBe(true);
    expect(draftHasInput(draftOf({ content: { markdown: "a", language: "ja" } }), start)).toBe(true);
    expect(draftHasInput(draftOf({ description: "短い" }), start)).toBe(true);
    expect(draftHasInput(draftOf({ categorySlug: "local-life" }), start)).toBe(true);
    expect(draftHasInput(draftOf({ content: { markdown: "", language: "ja", author: { name: "a", role: "b", bio: "c" } } }), start)).toBe(true);
    expect(draftHasInput(draftOf({ cover: { assetId: "a", alt: "", credit: "", webConfirmed: false } }), start)).toBe(true);
    expect(draftHasInput(draftOf({ draftProductLinks: [{ providerId: "provider-a", productId: "product-a" }] }), start)).toBe(true);
  });

  it("体験から来て初めから付いている関連付けは、入力ではない（外せば入力）", () => {
    const linked = { draftProductLinks: [{ providerId: "provider-a", productId: "product-a" }] };
    expect(draftHasInput(draftOf({ draftProductLinks: linked.draftProductLinks }), linked)).toBe(false);
    expect(draftHasInput(draftOf(), linked)).toBe(true);
  });
});

describe("作成の送信（#927）", () => {
  it("記事 ID・名義・題・本文・言語を送り、?experience= を付ける。答えをそのまま返す", async () => {
    const api = asApi(async () => ({ guide: created(1, { title: "雨" }) }));
    const result = await createNewArticle({ guide, draft: draftOf({ title: "雨", categorySlug: "local-life" }), experience: "tea-walk", api });
    expect(result).toEqual({ guide: created(1, { title: "雨" }), behind: false });
    const [path, init] = api.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/write/api/guides?experience=tea-walk");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      id: ID, subject: { kind: "PROVIDER", providerId: "provider-a" }, slug: guide.slug, title: "雨", description: "",
      categorySlug: "local-life", content: { markdown: "", language: "ja" },
    });
  });

  it("自分の記事は WRITER の名義。体験が無ければ query は付けない。形を外した記事 URL は、作る前の URL に戻す", async () => {
    const api = asApi(async () => ({ guide: created(1) }));
    await createNewArticle({ guide: { ...guide, subject: { kind: "WRITER" } }, draft: draftOf({ title: "a", slug: "Bad Slug" }), experience: null, api });
    const [path, init] = api.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/write/api/guides");
    expect(JSON.parse(init.body as string)).toMatchObject({ subject: { kind: "WRITER" }, slug: guide.slug });
  });

  it("同じ ID の作成が、答えの届く前にサーバーで済んでいたとき（内容が違うと断られる）は、作られた記事を引き取り、続けて保存させる", async () => {
    const earlier = created(1, { title: "雨" });
    const api = asApi(async (path, init) => {
      if (init?.method === "POST") throw new WriteApiError("conflict", 409);
      expect(path).toBe(`/write/api/guides/${ID}`);
      return { guide: earlier };
    });
    expect(await createNewArticle({ guide, draft: draftOf({ title: "雨の日" }), experience: null, api })).toEqual({ guide: earlier, behind: true });
    // 内容が同じなら、続けて保存する必要は無い
    expect(await createNewArticle({ guide, draft: draftOf({ title: "雨" }), experience: null, api })).toEqual({ guide: earlier, behind: false });
  });

  it("作られた記事を読めない断り（別の記事が同じ URL を使っている、など）は、そのまま断りとして返す。ほかの失敗も同じ", async () => {
    const conflict = new WriteApiError("conflict", 409);
    const api = asApi(async (_path, init) => { if (init?.method === "POST") throw conflict; throw new WriteApiError("not-found", 404); });
    await expect(createNewArticle({ guide, draft: draftOf({ title: "a" }), experience: null, api })).rejects.toBe(conflict);
    const down = new WriteApiError("unavailable", 503);
    await expect(createNewArticle({ guide, draft: draftOf({ title: "a" }), experience: null, api: asApi(async () => { throw down; }) })).rejects.toBe(down);
  });
});

describe("保存の待ち行列で、作成は1回だけ（連打・再試行・入力の続き、#927）", () => {
  function setup(options: { readonly failFirst?: boolean } = {}) {
    let attempts = 0;
    const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
    const api = asApi(async (path, init) => {
      const body = JSON.parse(init?.body as string) as Record<string, unknown>;
      calls.push({ method: init?.method ?? "GET", path, body });
      if (init?.method === "POST") {
        attempts += 1;
        if (options.failFirst && attempts === 1) throw new WriteApiError("unavailable", 503);
        return { guide: created(1, { title: String(body.title) }) };
      }
      return { guide: created(Number(body.expectedRevision) + 1, { title: String(body.title) }) };
    });
    const onGuide = vi.fn();
    const onCreated = vi.fn();
    const saver = guideSaver({ guide, experience: null, creating: true, onGuide, onCreated, api });
    const queue = new WriteAutosaveQueue(draftOf(), 0, saver, () => {}, 0);
    return { api, calls, queue, onGuide, onCreated };
  }

  it("続けて何度書いても、作成は1回。続きの入力は更新で、作った版から続く", async () => {
    const { calls, queue, onCreated } = setup();
    queue.update(draftOf({ title: "雨" }));
    queue.update(draftOf({ title: "雨の" }));
    queue.update(draftOf({ title: "雨の日" }));
    const flushing = queue.flush();
    queue.update(draftOf({ title: "雨の日の鎌倉" }));
    expect(await flushing).toBe(true);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", body: { id: ID, title: "雨の日" } });
    expect(calls.slice(1).map((call) => [call.method, call.path, call.body.expectedRevision])).toEqual([["PATCH", `/write/api/guides/${ID}`, 1]]);
    expect(queue.revision).toBe(2);
    expect(onCreated).toHaveBeenCalledOnce();
    queue.update(draftOf({ title: "もう一度" }));
    await queue.flush();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { expectedRevision: 2, title: "もう一度" } });
  });

  it("作成が通信で失敗しても入力は残り、押し直しは同じ ID の作成（二重に作らない）", async () => {
    const { calls, queue, onCreated } = setup({ failFirst: true });
    queue.update(draftOf({ title: "雨" }));
    expect(await queue.flush()).toBe(false);
    expect(queue.state).toMatchObject({ phase: "failed", dirty: true });
    expect(onCreated).not.toHaveBeenCalled();
    expect(await queue.retry()).toBe(true);
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body.id).toBe(posts[0]!.body.id);
    expect(onCreated).toHaveBeenCalledOnce();
    expect(queue.state.phase).toBe("saved");
  });

  it("何も書かなければ（更新が無ければ）、何も送らない", async () => {
    const { api, queue } = setup();
    expect(await queue.flush()).toBe(true);
    expect(api).not.toHaveBeenCalled();
  });

  it("すでにある記事の保存は、作成せず、更新だけ", async () => {
    const api = asApi(async (_path, init) => ({ guide: created(Number(JSON.parse(init?.body as string).expectedRevision) + 1) }));
    const saver = guideSaver({ guide: created(3), experience: null, creating: false, onGuide: () => {}, api });
    expect(await saver(draftOf({ title: "a" }), 3)).toEqual({ revision: 4 });
    expect((api.mock.calls[0] as [string, RequestInit])[1].method).toBe("PATCH");
  });
});
