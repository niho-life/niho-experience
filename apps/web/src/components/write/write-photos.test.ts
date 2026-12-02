import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { WriteMediaAsset } from "@/lib/write/client-types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/write/x" }));

import { coverOf, WriteCoverPanel } from "./WriteCoverPanel";
import { WritePhotoPicker } from "./WritePhotoPicker";

const noop = () => {};
const asset = (id: string, over: Partial<WriteMediaAsset> = {}): WriteMediaAsset => ({ id, width: 1600, height: 1067, webConfirmed: true, publicCredit: "NIHO", ...over });
const panel = (over: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(WriteCoverPanel, {
  articleId: "art-1", cover: null, initialAssets: [], assetsAvailable: true, disabled: false, sectionRef: { current: null }, onChange: noop, onBusyChange: noop, ...over,
} as Parameters<typeof WriteCoverPanel>[0]));

describe("カバー写真（右の列の上、#925）", () => {
  it("無いときは「写真を選ぶ」（置いても入る）だけ。説明の欄は出さない", () => {
    const html = panel();
    expect(html).toContain("写真を選ぶ");
    expect(html).toContain("ここに置いても入ります");
    expect(html).not.toContain("写真の説明");
  });

  it("あるときは、大きな写真に「入れ替える・はずす」と、任意の説明。許諾・クレジット・取り消しは出さない", () => {
    const html = panel({ cover: { assetId: "ast-1", alt: "筆で線を引く", credit: "NIHO", webConfirmed: true } });
    expect(html).toContain("/write/api/guides/art-1/media/ast-1");
    expect(html).toContain(">入れ替える<");
    expect(html).toContain(">はずす<");
    expect(html).toContain("写真の説明（任意）");
    expect(html).toContain("空なら、題を使います。");
    expect(html).not.toMatch(/クレジット|掲載許諾|権利|公開クレジット/);
  });

  it("写真を読み込めないときは、いまのカバーを保って、操作を止める", () => {
    const html = panel({ assetsAvailable: false, cover: { assetId: "ast-1", alt: "", credit: "", webConfirmed: false } });
    expect(html).toContain("操作を止めています");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>入れ替える/);
  });

  it("選んだ写真から作るカバーは、写真の記録（クレジット・許諾）をそのまま持つ。説明は空で始める", () => {
    expect(coverOf(asset("a"))).toEqual({ assetId: "a", alt: "", credit: "NIHO", webConfirmed: true });
    expect(coverOf(asset("a", { publicCredit: undefined, webConfirmed: false }), "説明")).toEqual({ assetId: "a", alt: "説明", credit: "", webConfirmed: false });
  });
});

describe("写真選び（#925）", () => {
  const picker = (assets: readonly WriteMediaAsset[]) => renderToStaticMarkup(createElement(WritePhotoPicker, { articleId: "art-1", open: false, initialAssets: assets, onClose: noop, onPick: noop, onBusyChange: noop }));

  it("上げた写真を、小さな画像で並べる（名前の一覧にしない）。許諾・クレジットは出さない", () => {
    const html = picker([asset("a"), asset("b")]);
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('aria-label="写真 1"');
    expect(html).toContain('aria-label="写真 2"');
    expect(html).toContain("新しい写真を入れる");
    expect(html).toContain("ここに置いても入ります");
    expect(html).not.toMatch(/公開クレジット|掲載許諾|権利/);
  });

  it("まだ無いときは、新しい写真を入れるよう言う", () => {
    expect(picker([])).toContain("まだ写真がありません");
  });
});
