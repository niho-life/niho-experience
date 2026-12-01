import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@niho/experience-presentation/v1", () => ({ BrandWordmark: () => null }));
vi.mock("./HostAppWindow", () => ({ HostLoginLink: ({ href, children, className }: { href: string; children: unknown; className?: string }) => ({ type: "a", props: { href, children, className }, key: null, $$typeof: Symbol.for("react.transitional.element") }) }));

import { OPERATOR_INVITATION_CHECK_FAILED_TEXT, OPERATOR_INVITATION_OLD_TEXT, OPERATOR_INVITATION_OTHER_ACCOUNT_TEXT, ProductOperatorInvitation } from "./ProductOperatorInvitation";

const ID = "0f8fad5b-d9cb-469f-a165-708677289501";
const render = (props: Partial<Parameters<typeof ProductOperatorInvitation>[0]> = {}) => renderToStaticMarkup(createElement(ProductOperatorInvitation, {
  invitationId: ID, prepared: true, loginHref: null, detail: null, nihoLogin: true, switchHref: `/host/auth/login?invitationId=${ID}&switch=1`, ...props,
}));

describe("商品の招待が使えないとき（#890）", () => {
  it("古いリンク（期限切れ・取り消し・不明）は、招待した人に頼み直すと言う。ログインし直す操作は出さない", () => {
    for (const problem of ["expired", "revoked", "invalid", null] as const) {
      const html = render({ problem });
      expect(html, String(problem)).toContain(OPERATOR_INVITATION_OLD_TEXT);
      expect(html, String(problem)).toContain("招待した人に、新しいリンクを頼んでください");
      expect(html, String(problem)).not.toContain("別のアカウントでログインする");
      expect(html, String(problem)).toContain("NIHOに問い合わせ");
    }
  });

  it("別のアカウントで参加済みなら、そう言い、参加したアカウントで入り直す操作（アカウントの選び直し）を出す", () => {
    const html = render({ problem: "other-account" });
    expect(html).toContain(OPERATOR_INVITATION_OTHER_ACCOUNT_TEXT);
    expect(html).not.toContain("期限が切れたか");
    expect(html).toMatch(/<a href="\/host\/auth\/login\?invitationId=[^"]*&amp;switch=1"[^>]*>別のアカウントでログインする<\/a>/);
    expect(html).toContain("NIHOに問い合わせ");
  });

  it("確かめられなかった（一時的な失敗）ときは、期限切れと決めつけず、開き直してもらう（問い合わせつき）", () => {
    const html = render({ problem: "unavailable" });
    expect(html).toContain(OPERATOR_INVITATION_CHECK_FAILED_TEXT);
    expect(html).not.toContain(OPERATOR_INVITATION_OLD_TEXT);
    expect(html).not.toContain("期限が切れた");
    expect(html).toMatch(/<a href="\/host\/invitations\/[^"]*"[^>]*>もう一度開く<\/a>/);
    expect(html).toContain("NIHOに問い合わせ");
  });

  it("使える招待は、失敗の文も問い合わせも出さない", () => {
    const html = render({ detail: { productTitle: "Kamakura Walk", sellerDisplayName: "合成ホスト", assignmentLabel: "案内" }, problem: null });
    expect(html).not.toContain("招待リンクは");
    expect(html).not.toContain("NIHOに問い合わせ");
    expect(html).toContain("参加する");
  });
});
