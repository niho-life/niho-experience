import { notFound } from "next/navigation";
import Link from "next/link";
import { WriteEditor } from "@/components/write/WriteEditor";
import { WriteList } from "@/components/write/WriteList";
import { WriteNewArticle } from "@/components/write/WriteNewArticle";
import { config } from "@/lib/config";
import type { WriteGuide } from "@/lib/write/client-types";
import { openWriteBody, photoAltFor } from "@/lib/write/document";
import { BODY_ONE_TABLE, BODY_ONE_TABLE_ONE_NOTE, BODY_ONE_TABLE_TWO_NOTES, BODY_UNREADABLE, BODY_WITH_LEGACY_PHOTO, SYNTHETIC_PHOTO_ID } from "@/lib/write/fixtures/write-bodies";

export const dynamic = "force-dynamic";

const ARTICLE_ID = "00000000-0000-4000-8000-000000000478";
const COVER_ID = "00000000-0000-4000-8000-000000000479";
const GUIDE: WriteGuide = {
  id: ARTICLE_ID,
  slug: "slow-kamakura-morning",
  subject: { kind: "PROVIDER", providerId: "provider-e2e" },
  title: "A slow Kamakura morning",
  description: "A quiet guide to the neighborhood.",
  categorySlug: "local-life",
  content: { markdown: "## Start with the market\n\nWalk slowly and greet the neighbors.", language: "en", author: { name: "Sample Writer", role: "Local host", bio: "Writes about everyday Kamakura." } },
  draftProductLinks: [],
  status: "DRAFT",
  revision: 1,
  createdAtUtc: "2026-11-08T00:00:00.000Z",
  updatedAtUtc: "2026-11-08T00:00:00.000Z",
};
const PUBLISHED_GUIDE: WriteGuide = {
  ...GUIDE,
  id: "00000000-0000-4000-8000-000000000480",
  slug: "published-neighborhood-story",
  title: "Published neighborhood story",
  status: "PUBLISHED",
  revision: 4,
  currentPublication: { id: 1, number: 1, sourceRevision: 3, visibility: "PUBLIC", publishedAtUtc: "2026-11-08T00:00:00.000Z" },
};
const STOPPED_GUIDE: WriteGuide = {
  ...GUIDE,
  id: "00000000-0000-4000-8000-000000000481",
  slug: "stopped-neighborhood-story",
  title: "Stopped neighborhood story",
  status: "STOPPED",
};
const CHROME = {
  account: { displayName: "Synthetic Owner", iconUrl: null },
  providers: [{ id: "provider-e2e", displayName: "Synthetic Owner" }],
  nihoAppUrl: "https://example.invalid",
};
/** 公開後に保存した変更がある（revision が公開版の +1 を超える）。 */
const CHANGED_GUIDE: WriteGuide = {
  ...PUBLISHED_GUIDE,
  id: "00000000-0000-4000-8000-000000000482",
  slug: "changed-neighborhood-story",
  title: "Published story with unpublished edits",
  revision: 9,
  updatedAtUtc: "2026-11-27T01:00:00.000Z",
};
const OPS_STOPPED_GUIDE: WriteGuide = { ...GUIDE, id: "00000000-0000-4000-8000-000000000483", slug: "ops-stopped-story", title: "Stopped by operations", status: "OPS_STOPPED" };
const UNTITLED_GUIDE: WriteGuide = { ...GUIDE, id: "00000000-0000-4000-8000-000000000484", slug: "untitled-draft", title: "", categorySlug: undefined };
const SECOND_HOST_GUIDE: WriteGuide = { ...PUBLISHED_GUIDE, id: "00000000-0000-4000-8000-000000000485", slug: "second-host-story", title: "Second host story", subject: { kind: "PROVIDER", providerId: "provider-two" }, draftProductLinks: [{ providerId: "provider-two", productId: "product-two" }] };
const SECOND_HOST = { id: "provider-two", displayName: "Second Owner" };
/** ホストが0件で、記事ライターだけの人。 */
const WRITER_CHROME = { ...CHROME, providers: [], writerStatus: "authorized" as const };
const WRITER_GUIDE: WriteGuide = { ...GUIDE, id: "00000000-0000-4000-8000-000000000486", slug: "my-personal-story", title: "My personal story", subject: { kind: "WRITER" } };
const WRITER_GUIDE_AT_ARTICLE_ID: WriteGuide = { ...GUIDE, subject: { kind: "WRITER" } };
const LIST_ARTICLES = [{ ...GUIDE, cover: { assetId: COVER_ID, alt: "Synthetic cover", credit: "Synthetic", webConfirmed: true } }, PUBLISHED_GUIDE, STOPPED_GUIDE];
const FULL_ARTICLES = [...LIST_ARTICLES, CHANGED_GUIDE, OPS_STOPPED_GUIDE, UNTITLED_GUIDE];
const CATEGORIES = [{ slug: "local-life", labelEn: "Local life", labelJa: "暮らし", displayOrder: 1 }] as const;

/** Browser-test fixture only. Every normal runtime answers 404. APIs remain browser-intercepted synthetic responses. */
export default async function WriteE2EFixture({ params }: { readonly params: Promise<{ readonly step?: string[] }> }) {
  if (process.env.WRITE_UI_E2E_FIXTURE !== "true" || config.apiMode !== "mock") notFound();
  const step = (await params).step ?? [];
  // 新しい記事（#927）：空の書く画面。最初に書いたとき、下書きを作る。`new-en` は、直前に書いた言語が英語のホスト。
  if (step[0] === "new" || step[0] === "new-en") return <WriteNewArticle chrome={CHROME} subject={{ kind: "PROVIDER", providerId: "provider-e2e" }} language={step[0] === "new-en" ? "en" : "ja"} categories={CATEGORIES} products={[{ id: "product-e2e", providerId: "provider-e2e", slug: "tea-walk", title: "Tea walk" }]} experience="tea-walk" editPath="/write/write-e2e-fixture/edit" />;
  if (["list", "list-empty", "list-multi", "list-states", "list-writer"].includes(step[0] ?? "")) {
    const writer = step[0] === "list-writer";
    const multiple = step[0] === "list-multi" || step[0] === "list-states";
    const chrome = writer ? WRITER_CHROME : { ...CHROME, providers: multiple ? [...CHROME.providers, SECOND_HOST] : CHROME.providers };
    const articles = step[0] === "list-empty" ? [] : step[0] === "list-states" ? [...FULL_ARTICLES, SECOND_HOST_GUIDE] : writer ? [WRITER_GUIDE] : LIST_ARTICLES;
    return <WriteList chrome={chrome} articles={articles} categories={CATEGORIES} experience="tea-walk" newPath="/write/write-e2e-fixture/new" />;
  }
  // 本文の合成の原稿（#923）: 表・囲み・確認の印、開けない本文、旧形式の写真。実際の記事の原稿は使わない。
  const bodies: Record<string, string> = { "edit-table": BODY_ONE_TABLE, "edit-table-notes": BODY_ONE_TABLE_TWO_NOTES, "edit-table-note": BODY_ONE_TABLE_ONE_NOTE, "edit-unreadable": BODY_UNREADABLE, "edit-legacy-photo": BODY_WITH_LEGACY_PHOTO };
  const syntheticBody = bodies[step[0] ?? ""];
  if (syntheticBody !== undefined && step[1] === ARTICLE_ID) {
    const body = openWriteBody(syntheticBody, { photoAlt: photoAltFor("鎌倉の朝を歩く", "ja") });
    return <WriteEditor
      guide={{ ...GUIDE, title: "鎌倉の朝を歩く", description: "朝の鎌倉を、順番に歩く案内。", content: { markdown: syntheticBody, language: "ja", author: GUIDE.content.author! } }}
      categories={CATEGORIES}
      products={[{ id: "product-e2e", providerId: "provider-e2e", slug: "tea-walk", title: "Tea walk" }]}
      assets={[{ id: SYNTHETIC_PHOTO_ID, width: 800, height: 600, publicCredit: "NIHO", webConfirmed: true }]}
      initialDocument={body.document}
      bodyProblem={body.problem}
      chrome={CHROME}
    />;
  }
  if (!["edit", "edit-photo", "edit-ops", "edit-aux", "edit-multi-provider", "edit-revoked-link", "edit-writer", "edit-published", "edit-blank", "edit-blank-ja"].includes(step[0] ?? "") || step[1] !== ARTICLE_ID) return <main id="main" className="write-state"><h1>Writer browser fixture</h1><Link href="/write/write-e2e-fixture/new">NIHOでログインして記事を書く</Link></main>;
  const withCover = step[0] === "edit-photo";
  const multiProvider = step[0] === "edit-multi-provider";
  const writerOnly = step[0] === "edit-writer";
  // 本文が空の記事（空欄の案内を、英語と日本語で確かめる、#870）
  const blank = step[0] === "edit-blank" || step[0] === "edit-blank-ja";
  const editorGuide = blank ? { ...GUIDE, title: "", content: { markdown: "", language: step[0] === "edit-blank-ja" ? "ja" as const : "en" as const } } : step[0] === "edit-published" ? { ...PUBLISHED_GUIDE, id: ARTICLE_ID } : writerOnly ? WRITER_GUIDE_AT_ARTICLE_ID : step[0] === "edit-revoked-link" ? { ...GUIDE, draftProductLinks: [{ providerId: "provider-revoked", productId: "product-revoked" }] } : multiProvider ? { ...GUIDE, subject: { kind: "PROVIDER" as const, providerId: "provider-two" } } : GUIDE;
  return <WriteEditor
    guide={step[0] === "edit-ops" ? { ...editorGuide, status: "OPS_STOPPED", opsStopReason: "Synthetic policy review", opsStopContact: "support@example.invalid" } : withCover ? { ...editorGuide, content: { ...editorGuide.content, markdown: `${editorGuide.content.markdown}\n\n![A table at NIHO](niho-guide-asset:${COVER_ID})` }, cover: { assetId: COVER_ID, alt: "A table at NIHO", credit: "NIHO", webConfirmed: true } } : editorGuide}
    categories={CATEGORIES}
    products={[{ id: "product-e2e", providerId: "provider-e2e", slug: "tea-walk", title: "Tea walk" }]}
    assets={withCover ? [{ id: COVER_ID, width: 800, height: 600, publicCredit: "NIHO", webConfirmed: true }] : []}
    initialDocument={blank ? { type: "doc", content: [{ type: "paragraph" }] } : { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Start with the market" }] }, { type: "paragraph", content: [{ type: "text", text: "Walk slowly and greet the neighbors." }] }, ...(withCover ? [{ type: "guideFigure", attrs: { assetId: COVER_ID, alt: "A table at NIHO" } }] : [])] }}
    chrome={writerOnly ? WRITER_CHROME : { ...CHROME, providers: multiProvider ? [...CHROME.providers, SECOND_HOST] : CHROME.providers }}
    categoriesAvailable={step[0] !== "edit-aux"}
    assetsAvailable={step[0] !== "edit-aux"}
    productsAvailable={step[0] !== "edit-aux"}
  />;
}
