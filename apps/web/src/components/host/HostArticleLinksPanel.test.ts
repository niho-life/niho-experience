import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { articleInvitedText, articleLinkProblem, articleRevokeText, HostArticleLinksPanel } from "./HostArticleLinksPanel";

describe("HostArticleLinksPanel", () => {
  it("renders a labelled email-only invitation control with a non-submit action", () => {
    const html = renderToStaticMarkup(createElement(HostArticleLinksPanel, { providerId: "provider.synthetic:1" }));
    expect(html).toContain('id="settings-article-invite"');
    expect(html).toContain('aria-labelledby="settings-article-invite"');
    expect(html).toContain('type="email"');
    expect(html).toContain('autoComplete="email"');
    expect(html).toContain('<button type="button"');
    expect(html).toContain("招待する");
    expect(html).not.toContain("nihoUserId");
  });

  it("starts as loading, never as an empty list or an error, and keeps the invitation control", () => {
    const html = renderToStaticMarkup(createElement(HostArticleLinksPanel, { providerId: "provider.synthetic:1" }));
    expect(html).toContain("記事ライターとのつながりを読み込んでいます…");
    expect(html).not.toContain("まだ、記事ライターとのつながりはありません");
    expect(html).not.toContain("確認できませんでした");
    // An empty address cannot be sent.
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>招待する<\/button>/);
  });

  it("tells a sign-in that ended, a host that is not the owner's, no published experience and an outage apart (#868)", () => {
    expect(articleLinkProblem(401)).toBe("signed-out");
    expect(articleLinkProblem(403)).toBe("forbidden");
    expect(articleLinkProblem(404)).toBe("no-experience");
    expect(articleLinkProblem(503)).toBe("unavailable");
    expect(articleLinkProblem(0)).toBe("unavailable");
    expect(articleLinkProblem(500)).toBe("unavailable");
  });

  it("names who the invitation went to and who a withdrawal is with", () => {
    expect(articleInvitedText("writer@example.test")).toContain("writer@example.test に招待を送りました");
    expect(articleRevokeText({ state: "PENDING", writerName: "合成 ライター" }).title).toBe("合成 ライターさんへの招待を取り消しますか？");
    const accepted = articleRevokeText({ state: "ACCEPTED", writerName: "合成 ライター" });
    expect(accepted.title).toBe("合成 ライターさんとのつながりを取り消しますか？");
    expect(accepted.description).toContain("合成 ライターさんは、このホストの体験を記事で紹介できなくなります");
  });
});
