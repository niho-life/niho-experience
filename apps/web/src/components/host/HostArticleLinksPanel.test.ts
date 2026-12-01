import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { hostReturnPathOrNull, HOST_LOGIN_PATH } from "@/lib/host/routes";
import { articleInvitedText, articleLinkProblem, articleLinkSignIn, articleRevokeText, HostArticleLinksPanel } from "./HostArticleLinksPanel";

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

  it("leads to the sign-in that fixes the failure, never to the plain sign-in page that sends a signed-in person home (#868)", () => {
    // A session that ended or cannot be used any more: NIHO again, with reauth.
    expect(articleLinkSignIn("signed-out", false)).toEqual({ href: "/host/auth/login?reauth=1", label: "NIHO アカウントでログインし直す" });
    // Not the owner's account: the owner's, through NIHO's account choice, only where it is open.
    expect(articleLinkSignIn("forbidden", true)).toEqual({ href: "/host/auth/login?switch=1", label: "別の NIHO アカウントでログインする" });
    expect(articleLinkSignIn("forbidden", false)).toBeNull();
    // The other failures are not helped by signing in.
    expect(articleLinkSignIn("no-experience", true)).toBeNull();
    expect(articleLinkSignIn("unavailable", true)).toBeNull();
    for (const problem of ["signed-out", "forbidden"] as const) expect(articleLinkSignIn(problem, true)?.href).not.toBe(HOST_LOGIN_PATH);
    // No return page rides along, and the pages a sign-in may return to are not widened to 設定 › 記事連携.
    expect(articleLinkSignIn("signed-out", true)?.href).not.toContain("returnTo");
    expect(hostReturnPathOrNull("/host/settings?providerId=provider-a&section=articles")).toBeNull();
  });
});
