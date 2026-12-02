import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { WriteGuide } from "@/lib/write/client-types";

vi.mock("next/navigation", () => ({ usePathname: () => "/write", useSearchParams: () => new URLSearchParams() }));

import { WriteWorkspace, type WriteChromeProps } from "./WriteWorkspace";

const chrome = (overrides: Partial<WriteChromeProps> = {}): WriteChromeProps => ({
  account: { displayName: "Synthetic person", iconUrl: null },
  providers: [{ id: "provider-one", displayName: "Synthetic host" }, { id: "provider-two", displayName: "Second host" }],
  nihoAppUrl: "https://niho.example",
  ...overrides,
});
const article: WriteGuide = {
  id: "00000000-0000-4000-8000-000000000478", slug: "slow-kamakura-morning", subject: { kind: "PROVIDER", providerId: "provider-two" },
  title: "A slow Kamakura morning", description: "", content: { markdown: "", language: "en" }, draftProductLinks: [], status: "DRAFT", revision: 1,
  createdAtUtc: "2026-11-08T00:00:00.000Z", updatedAtUtc: "2026-11-08T00:00:00.000Z",
};
const render = (props: Omit<Parameters<typeof WriteWorkspace>[0], "children">) => renderToStaticMarkup(createElement(WriteWorkspace, props as Parameters<typeof WriteWorkspace>[0], createElement("main", { id: "main" }, "本文")));

describe("記事の枠は /host と同じ上部ヘッダー（#845）", () => {
  it("左のサイドバーではなく、ヘッダー（72px の `--host-top`）と本文だけで組む", () => {
    const html = render({ chrome: chrome(), writePath: "/write" });
    expect(html).toContain("data-host-header");
    expect(html).toContain("--host-top:72px");
    expect(html).not.toMatch(/h-dvh|border-r border-line/);
    expect(html).not.toContain("サイドバー");
  });

  it("ホストが複数でも、記事のホストをヘッダーに出し、リンクはそのホストを引き継ぐ（URL に ?providerId= が無くても）", () => {
    const html = render({ chrome: chrome(), current: article, writePath: "/write" });
    expect(html).toContain("Second host");
    expect(html).toContain('href="/host/home?providerId=provider-two"');
    expect(html).toContain('href="/host/menu?providerId=provider-two"');
  });

  it("オーナーのメニューに「記事」がある。ヘッダーの毎日の入口に記事の並びは出ない", () => {
    const html = render({ chrome: chrome(), writePath: "/write?experience=tea-walk" });
    expect(html).toContain('href="/write?experience=tea-walk"');
    expect(html).toContain("売上");
    expect(html).toContain("設定");
  });

  it("準備中のレビューは、メニューにも出さない", () => {
    expect(render({ chrome: chrome(), writePath: "/write" })).toContain("レビュー");
    expect(render({ chrome: chrome({ reviewsUnavailable: true }), writePath: "/write" })).not.toContain("レビュー");
  });

  it("スマホは、ホストの画面（メニュー）へ戻る1行だけ（ヘッダーは md 以上）", () => {
    const html = render({ chrome: chrome({ providers: [{ id: "provider-one", displayName: "Synthetic host" }] }), writePath: "/write" });
    expect(html).toContain('aria-label="ホストの画面へ戻る"');
    // `/write` does not see the host the console keeps chosen (#964): the way back names the host the header shows.
    expect(html).toContain('href="/host/menu?providerId=provider-one"');
    expect(html).toContain("md:hidden");
  });
});

describe("ホストが0件の記事ライター（#845）", () => {
  const writerOnly = () => render({ chrome: chrome({ providers: [], writerStatus: "authorized" }), writePath: "/write" });

  it("ロゴは記事の一覧へ、メニューには「記事」とアカウントがある。ホストの毎日の入口は出ない", () => {
    const html = writerOnly();
    expect(html).toMatch(/<a[^>]*href="\/write"[^>]*>(?:(?!<\/a>).)*NIHO/s);
    expect(html).toContain("記事");
    expect(html).toContain('href="/write"');
    expect(html).toContain("アカウント");
    expect(html).toContain("ログアウト");
    expect(html).toContain("ホストを始める・サポート設定");
    expect(html).not.toContain('aria-label="ホストのメニュー"');
    expect(html).not.toContain("売上");
  });

  it("ホストがあるときは、記事のメニューの行とロゴは今までどおり（ホーム）", () => {
    const html = render({ chrome: chrome({ providers: [{ id: "provider-one", displayName: "Synthetic host" }] }), writePath: "/write" });
    expect(html).toContain('href="/host/home?providerId=provider-one"');
    expect(html).not.toContain("ホストを始める・サポート設定");
  });
});
