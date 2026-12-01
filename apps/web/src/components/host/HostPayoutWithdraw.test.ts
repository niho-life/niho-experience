import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostPayoutWithdraw } from "./HostPayoutWithdraw";

describe("「同意を取り消す」 (#868)", () => {
  const html = renderToStaticMarkup(createElement(HostPayoutWithdraw, { providerId: "provider-a", accountLast4: "0001", withdrawal: { total: 1, listings: [{ id: "tea", title: "お茶の散歩" }] } })).replace(/<!-- -->/g, "");

  it("is a small word-link that sends nothing and opens no dialog until it is pressed", () => {
    expect(html).toContain('<button type="button"');
    expect(html).toContain("同意を取り消す");
    expect(html).not.toContain("<dialog");
    // The long explanation and the sign-in note are in the confirmation, not on the page.
    expect(html).not.toContain("すでに入った予約はそのまま");
    expect(html).not.toContain("30 分以内");
    expect(html).not.toContain('type="submit"');
  });

  it("posts the same fields to the same route as before, so its destination and re-sign-in are unchanged", () => {
    expect(html).toContain('action="/host/api/payout-account-consent"');
    expect(html).toContain('method="post"');
    expect(html).toContain('name="providerId" value="provider-a"');
    expect(html).toContain('name="action" value="withdraw"');
    expect(html).toContain('name="accountLast4" value="0001"');
    expect(html).not.toContain('name="consentVersion"');
    expect(html).not.toContain('name="accepted"');
  });
});
