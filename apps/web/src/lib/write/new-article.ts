import { writeApi, WriteApiError, type GuideResponse } from "./api";
import type { WriteDraft, WriteGuide } from "./client-types";
import { createSlugFallback, slugFromTitle } from "./document";
import type { WriteLanguage } from "./language";

/*
 * 新しい記事（#927）：「新しい記事」を押すと、題も本文も空の書く画面がすぐ開く。下書きは、最初に書いたときに作る。
 * 何も書かずに離れたときは、何も残らない。作るのは1回だけ：画面の記事 ID（UUID）は開いたときに1つ決め、作成の送信はその ID を
 * 冪等キーにして（同じ ID・同じ内容は、何度送っても1つ）、保存の待ち行列が1つずつ送る。
 */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 画面を開くたびに別の ID。サーバーが渡す値は使わない（戻る・キャッシュで、前の画面の ID が入ると、別の画面が同じ記事を作ってしまう）。 */
export function newArticleId(): string {
  return crypto.randomUUID();
}

/**
 * まだ作っていない、空の記事。`revision: 0` が「保存されていない」印（保存済みの記事は 1 以上）。
 * URL は、題が決まる前に作るので、題からは作れない。ID から作る作成用の語（`draft-日付-乱数`）で、公開前に「記事URL」で直せる。
 */
export function blankGuide(input: {
  readonly id: string;
  readonly subject: WriteGuide["subject"];
  readonly language: WriteLanguage;
  readonly draftProductLinks?: WriteGuide["draftProductLinks"];
  readonly now: Date;
}): WriteGuide {
  const stamp = input.now.toISOString();
  return {
    id: input.id,
    slug: slugFromTitle("", createSlugFallback(input.id, input.now)),
    subject: input.subject,
    title: "",
    description: "",
    content: { markdown: "", language: input.language },
    draftProductLinks: input.draftProductLinks ?? [],
    status: "DRAFT",
    revision: 0,
    createdAtUtc: stamp,
    updatedAtUtc: stamp,
  };
}

/** `?experience=` の体験が、この持ち主の公開中の体験として選べるなら、関連付けの初期値（サーバーが作成のときに結ぶものと同じ判定）。 */
export function experienceLinkFor(subject: WriteGuide["subject"], products: readonly { readonly id: string; readonly providerId: string; readonly slug: string }[], experience: string | null): WriteGuide["draftProductLinks"] {
  if (!experience || subject.kind !== "PROVIDER") return [];
  const product = products.find((candidate) => candidate.slug === experience && candidate.providerId === subject.providerId);
  return product ? [{ providerId: product.providerId, productId: product.id }] : [];
}

/** 新しい記事の画面を開いたときに1回：ID（と、そこから作る URL・時刻）を決めた、空の記事。 */
export function startNewGuide(input: {
  readonly subject: WriteGuide["subject"];
  readonly language: WriteLanguage;
  readonly products: readonly { readonly id: string; readonly providerId: string; readonly slug: string }[];
  readonly experience: string | null;
}): WriteGuide {
  return blankGuide({ id: newArticleId(), subject: input.subject, language: input.language, draftProductLinks: experienceLinkFor(input.subject, input.products, input.experience), now: new Date() });
}

/**
 * 新しい記事の書く名義（名義は作成後に変えられない）。`as`（`writer` かホストの ID）があればそれ（その名義で書けないなら null）。
 * 無ければ、`?experience=` の体験を持つホスト、名義が1つならそれ、複数なら直前に書いた記事の名義、無ければ最初のホスト（なければ自分の記事）。
 */
export function chooseNewSubject(input: {
  readonly writer: boolean;
  readonly hostIds: readonly string[];
  readonly as: string | null;
  /** `?experience=` の体験を持つホスト（呼び手が、`as` が無いときだけ調べる）。 */
  readonly experienceOwner: string | null;
  readonly recent: WriteGuide["subject"] | null;
}): WriteGuide["subject"] | null {
  if (input.as !== null) {
    if (input.as === "writer") return input.writer ? { kind: "WRITER" } : null;
    return input.hostIds.includes(input.as) ? { kind: "PROVIDER", providerId: input.as } : null;
  }
  if (input.experienceOwner !== null && input.hostIds.includes(input.experienceOwner)) return { kind: "PROVIDER", providerId: input.experienceOwner };
  const choices: WriteGuide["subject"][] = [...input.hostIds.map((providerId) => ({ kind: "PROVIDER" as const, providerId })), ...(input.writer ? [{ kind: "WRITER" as const }] : [])];
  if (choices.length <= 1) return choices[0] ?? null;
  const recent = input.recent;
  const same = (a: WriteGuide["subject"]) => recent !== null && a.kind === recent.kind && (a.kind !== "PROVIDER" || (recent.kind === "PROVIDER" && a.providerId === recent.providerId));
  return choices.find(same) ?? choices[0]!;
}

export function isUnsavedGuide(guide: Pick<WriteGuide, "revision">): boolean {
  return guide.revision === 0;
}

const norm = (value: string) => value.trim();

/**
 * 最初の入力か：空で始めたときの下書きから、言語以外の何かが変わった。言語だけを替えても作らない（空の画面で言語を選んだだけ）。
 * 本文の編集器が、触っていないのに変更を知らせても、空白だけなら入力にしない。
 */
export function draftHasInput(draft: WriteDraft, start: Pick<WriteDraft, "draftProductLinks">): boolean {
  const links = (list: WriteDraft["draftProductLinks"]) => list.map((link) => `${link.providerId}:${link.productId}`).sort().join(",");
  return norm(draft.title) !== "" || norm(draft.content.markdown) !== "" || norm(draft.description) !== ""
    || draft.categorySlug !== undefined || draft.cover !== null || draft.content.author !== undefined
    || links(draft.draftProductLinks) !== links(start.draftProductLinks);
}

type Api = typeof writeApi;

export interface CreatedArticle {
  readonly guide: WriteGuide;
  /** 作った（または前の送信が作っていた）記事が、いまの下書きと違う。呼び手は、続けて保存する。 */
  readonly behind: boolean;
}

function sameContent(guide: WriteGuide, draft: WriteDraft): boolean {
  return guide.slug === draft.slug && guide.title === draft.title && guide.description === draft.description
    && guide.categorySlug === draft.categorySlug && JSON.stringify(guide.content) === JSON.stringify(draft.content);
}

/**
 * 下書きを作る。同じ ID の作成が、答えが届く前にサーバーで済んでいたとき（通信の失敗のあとの再送で、入力が増えている）は、
 * サーバーが「同じ ID で内容が違う」と断る。そのときは、先に作られた記事を読んで引き取り、`behind` で続けて保存させる。
 * 読めないとき（別の記事が同じ URL を使っている、など）は、もとの断りをそのまま返す。
 */
export async function createNewArticle(input: {
  readonly guide: WriteGuide;
  readonly draft: WriteDraft;
  /** `?experience=` の体験の語。同じ持ち主の公開中の体験なら、サーバーが関連付ける。 */
  readonly experience: string | null;
  readonly api?: Api;
}): Promise<CreatedArticle> {
  const { guide, draft, experience } = input;
  const api = input.api ?? writeApi;
  const query = experience ? `?experience=${encodeURIComponent(experience)}` : "";
  const body = {
    id: guide.id,
    subject: guide.subject.kind === "WRITER" ? { kind: "WRITER" } : { kind: "PROVIDER", providerId: guide.subject.providerId },
    // 作る前に書き換えた記事 URL が形を外していても、作成は断られないようにする（形は保存のとき確かめられる）。
    slug: SLUG.test(draft.slug) && draft.slug.length <= 160 ? draft.slug : guide.slug,
    title: draft.title,
    description: draft.description,
    ...(draft.categorySlug === undefined ? {} : { categorySlug: draft.categorySlug }),
    content: draft.content,
  };
  try {
    const response = await api<GuideResponse>(`/write/api/guides${query}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { guide: response.guide, behind: false };
  } catch (error) {
    if (!(error instanceof WriteApiError) || error.kind !== "conflict") throw error;
    let existing: WriteGuide;
    try { existing = (await api<GuideResponse>(`/write/api/guides/${encodeURIComponent(guide.id)}`)).guide; }
    catch { throw error; }
    return { guide: existing, behind: !sameContent(existing, draft) };
  }
}

/**
 * 保存の待ち行列が呼ぶ「1回の保存」（#927）。まだ作っていない新しい記事（`creating`）は、最初の1回だけ作成の送信、そのあとは更新。
 * 待ち行列が1つずつしか送らないので、作成は同時に2つ走らない。作成が失敗したら、同じ ID でそのまま送り直す。
 */
export function guideSaver(input: {
  readonly guide: WriteGuide;
  readonly experience: string | null;
  readonly creating: boolean;
  readonly onGuide: (guide: WriteGuide) => void;
  /** 最初の作成が済んだとき。呼び手は URL を、作った記事のものに置き換える。 */
  readonly onCreated?: (guide: WriteGuide) => void;
  readonly api?: Api;
}): (draft: WriteDraft, savedRevision: number) => Promise<{ readonly revision: number }> {
  const api = input.api ?? writeApi;
  let created = !input.creating;
  return async (latest, savedRevision) => {
    let expectedRevision = savedRevision;
    if (!created) {
      const made = await createNewArticle({ guide: input.guide, draft: latest, experience: input.experience, api });
      created = true;
      input.onGuide(made.guide);
      input.onCreated?.(made.guide);
      // 前の送信が先に作っていて、いまの入力のほうが新しいときは、作った版を起点に続けて保存する。
      if (!made.behind) return { revision: made.guide.revision };
      expectedRevision = made.guide.revision;
    }
    const response = await api<GuideResponse>(`/write/api/guides/${encodeURIComponent(input.guide.id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...latest, expectedRevision }),
    });
    input.onGuide(response.guide);
    return { revision: response.guide.revision };
  };
}
