import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TeamError } from "./HostOperatingTeamPanel";

describe("メンバーの失敗（#869）", () => {
  it("失敗が無ければ何も出さない", () => {
    expect(renderToStaticMarkup(createElement(TeamError, { error: "" }))).toBe("");
  });

  it("文だけで終わらせない：読み込めなかったときは「読み直す」を添え、押せる範囲は 44px 以上", () => {
    const html = renderToStaticMarkup(createElement(TeamError, { error: "メンバーを読み込めませんでした。時間をおいて、もう一度お試しください。", onRetry: () => undefined }));
    expect(html).toMatch(/<p role="alert">メンバーを読み込めませんでした。[^<]*<\/p>/);
    expect(html).toMatch(/<button type="button"[^>]*>読み直す<\/button>/);
    expect(html).toContain("min-h-11");
  });

  it("読み込み中は、読み直すを押せず「読み込んでいます…」と言う", () => {
    const html = renderToStaticMarkup(createElement(TeamError, { error: "x", onRetry: () => undefined, retrying: true }));
    expect(html).toContain("disabled");
    expect(html).toContain("読み込んでいます…");
  });

  it("権限が終わった・ログインが切れたときは「ページを読み直す」。読み直しが要らない失敗（操作の失敗）には出さない", () => {
    const ended = renderToStaticMarkup(createElement(TeamError, { error: "ログインの有効期限が切れました。", retryLabel: "ページを読み直す", onRetry: () => undefined }));
    expect(ended).toContain("ページを読み直す");
    expect(renderToStaticMarkup(createElement(TeamError, { error: "招待を送れませんでした。もう一度お試しください。" }))).not.toContain("<button");
  });
});
