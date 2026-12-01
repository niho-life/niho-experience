import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { WriteDraft } from "@/lib/write/client-types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/write/x" }));

import { WritePublishDialog } from "./WritePublishDialog";
import { WriteSettingsPanel } from "./WriteSettingsPanel";
import { WriteTopBar, type WritePrimary } from "./WriteTopBar";

const noop = () => {};
const top = (primary: WritePrimary, menu = {}, statusLabel = "下書き") => renderToStaticMarkup(createElement(WriteTopBar, {
  listPath: "/write", onBack: noop, statusLabel, tone: "draft", saveLabel: "保存済み", savePhase: "saved", onPreview: noop, previewDisabled: false,
  primary, primaryRef: null, menu, onOpenSettings: noop, settingsRef: null,
}));

describe("編集画面の上の1行（#925）", () => {
  it("左「‹ 記事」・まん中「状態・保存」・右「プレビュー・主ボタン・設定・…」。題・公開 URL・言語の注意は無い", () => {
    const html = top({ kind: "publish", label: "公開する", tone: "primary", disabled: false, onPress: noop });
    expect(html).toContain('href="/write"');
    expect(html).toContain("write-publication-status\">下書き");
    expect(html).toContain("保存済み");
    expect(html).toContain(">プレビュー<");
    expect(html).toContain(">公開する<");
    expect(html).toContain('aria-label="記事の設定"');
    expect(html).not.toMatch(/write-editor-title|write-public-bar|write-language-note/);
  });

  it("主ボタンは、公開中で変更なし＝公開ページを見る（枠線のリンク）、ほかは公開の操作", () => {
    const view = top({ kind: "view", href: "/ja/guides/kamakura" }, {}, "公開中");
    expect(view).toContain('href="/ja/guides/kamakura"');
    expect(view).toContain('target="_blank"');
    expect(view).toContain("公開ページを見る");
    expect(view).not.toContain("bg-leaf");
    const publish = top({ kind: "publish", label: "変更を公開", tone: "primary", disabled: false, onPress: noop }, {}, "公開中・まだ公開していない変更があります");
    expect(publish).toContain("bg-leaf");
    expect(publish).toContain(">変更を公開<");
    expect(top({ kind: "publish", label: "もう一度公開する", tone: "primary", disabled: false, onPress: noop })).toContain(">もう一度公開する<");
    expect(top({ kind: "publish", label: "公開する", tone: "primary", disabled: true, onPress: noop })).toContain("disabled");
  });

  it("「…」は、プレビュー（スマホだけ）のほか、公開中だけ URL のコピー・見せる範囲・公開を停止。PC で出す項目が無ければ PC では出さない", () => {
    const draft = top({ kind: "publish", label: "公開する", tone: "primary", disabled: false, onPress: noop }, { preview: { disabled: false, onPress: noop } });
    expect(draft).toContain('data-desktop-empty="true"');
    expect(draft).not.toContain("公開ページの URL をコピー");
    const published = top({ kind: "view", href: "/guides/x" }, {
      preview: { disabled: false, onPress: noop }, copyUrl: { onPress: noop },
      visibility: { value: "だれでも", disabled: false, onPress: noop }, stop: { disabled: false, onPress: noop },
    }, "公開中");
    expect(published).not.toContain("data-desktop-empty");
    for (const word of ["公開ページの URL をコピー", "見せる範囲", "だれでも", "公開を停止"]) expect(published).toContain(word);
    expect(published).toContain('data-danger="true"');
  });
});

const dialog = (over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(WritePublishDialog, {
  open: false, onClose: noop, onClosed: noop, busy: false, publishing: false, published: false, missing: [], onFix: noop, error: null, language: "ja",
  visibility: "PUBLIC", onVisibility: noop, preview: { title: "朝の鎌倉", category: "散歩", coverUrl: null, coverAlt: "" }, onPublish: noop, ...over,
} as Parameters<typeof WritePublishDialog>[0]));

describe("公開を押したときの確認（#925）", () => {
  it("足りないものだけ「あと○つで公開できます」と言い、押す先を添える。公開するボタンは出さない", () => {
    const html = dialog({ missing: [{ id: "category", label: "カテゴリー" }, { id: "body", label: "日本語の本文と見出し" }] });
    expect(html).toContain("あと2つで公開できます");
    expect(html).toContain("カテゴリー");
    expect(html).toContain(">選ぶ<");
    expect(html).toContain(">本文へ<");
    expect(html).toContain(">閉じる<");
    expect(html).not.toContain(">公開する<");
    expect(html).not.toContain("見せる範囲");
  });

  it("そろっていれば、一覧に出る見え方と見せる範囲を見せて公開する。サイトは記事の言語で言う", () => {
    const ja = dialog();
    expect(ja).toContain("この記事を公開しますか");
    expect(ja).toContain("朝の鎌倉");
    expect(ja).toContain("散歩");
    expect(ja).toContain("日本語サイトの「読みもの」と検索に出ます");
    expect(ja).toContain("URL を知っている人だけ");
    expect(ja).toContain("一覧と検索には出ません");
    expect(ja).toContain(">公開する<");
    expect(ja).toContain(">やめる<");
    expect(dialog({ language: "en" })).toContain("英語サイトの「Guides」と検索に出ます");
    const changed = dialog({ published: true });
    expect(changed).toContain("変更を公開しますか");
    expect(changed).toContain(">変更を公開<");
  });
});

describe("公開の確認の URL の1行（最初の公開のときだけ）", () => {
  it("urlText があれば、公開の URL・変えられないこと・「変える」を出す。無ければ出さない", () => {
    const first = dialog({ urlText: "/ja/guides/kamakura-calligraphy-first-time-ja", onChangeUrl: noop });
    expect(first).toContain("公開の URL");
    expect(first).toContain("/ja/guides/kamakura-calligraphy-first-time-ja");
    expect(first).toContain("公開したあとは変えられません。");
    expect(first).toContain(">変える<");
    const later = dialog({ published: true });
    expect(later).not.toContain("公開の URL");
    expect(later).not.toContain(">変える<");
    // 足りないときは、URL の行は出さない（足りない物だけを言う）
    expect(dialog({ urlText: "/guides/x", onChangeUrl: noop, missing: [{ id: "category", label: "カテゴリー" }] })).not.toContain("公開の URL");
  });
});

const draft: WriteDraft = { slug: "morning-walk", title: "t", description: "紹介", categorySlug: "walks", content: { markdown: "", language: "ja" }, cover: null, draftProductLinks: [] };
const panel = (over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(WriteSettingsPanel, {
  open: false, onClose: noop, busy: false, cover: createElement("p", null, "COVER"), draft, categories: [{ slug: "walks", labelEn: "Walks", labelJa: "散歩", displayOrder: 1 }], categoriesAvailable: true,
  categoryRef: null, onCategory: noop, onDescription: noop, descriptionRef: null, author: { name: "花", role: "案内人", bio: "紹介" }, authorRef: null, authorInvalid: false, onAuthor: noop,
  products: [], productsAvailable: true, onToggleProduct: noop, unavailableLinks: [], onRemoveLink: noop, relatedRef: null, slugEditable: true, slugRef: null, onSlug: noop, ...over,
} as Parameters<typeof WriteSettingsPanel>[0]));

describe("右の列（#925）", () => {
  it("カバー写真 → カテゴリー → 短い紹介 → 著者 → 関連する体験 → 記事の URL の順。開閉（details）は無い", () => {
    const html = panel();
    const order = ["カバー写真", "カテゴリー", "短い紹介（任意）", "著者", "関連する体験", "記事の URL"].map((word) => html.indexOf(word));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).not.toMatch(/<details|<summary/);
    expect(html).toContain("一覧と検索に出ます。空なら、本文のはじめを使います。");
    expect(html).toContain("最初に公開すると、変えられなくなります。");
  });

  it("記事の URL は、最初の公開の前だけ", () => {
    const html = panel({ slugEditable: false });
    expect(html).not.toContain("記事の URL");
    expect(html).not.toContain("morning-walk");
  });
});
