import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { notificationPanelView } from "@/host/notifications";
import { HostNotificationPanel } from "./HostNotificationPanel";

/** 設定 › 通知設定: what the host is told about is the owner's; where it goes is the person's own (アカウント). Synthetic addresses only. */
const settings = { email: { addresses: ["kitchen@example.com"] }, items: [] };
const render = (role: "OWNER" | "EDITOR") => {
  const view = notificationPanelView(role === "OWNER" ? settings : null, role, "live");
  const rows = view.kind === "owner" ? view.rows : [];
  return renderToStaticMarkup(createElement(HostNotificationPanel, { view, rows, onToggle: () => {}, providerId: "provider-a" }))
    .replace(/<!-- -->/g, "");
};

describe("設定 › 通知設定 › 通知の届け先", () => {
  it("is one line that leads to アカウント, for every role, and shows no address or 'not available here' row (#868)", () => {
    for (const role of ["OWNER", "EDITOR"] as const) {
      const html = render(role);
      expect(html, role).toContain('aria-label="通知の届け先"');
      expect(html, role).toContain('href="/host/account?providerId=provider-a"');
      expect(html, role).toContain("アカウントで変える");
      expect(html, role).toContain("あなた個人の設定です");
      for (const gone of ["この環境では設定できません", "アカウントに設定したメールアドレス", "端末ごとに設定", "kitchen@example.com", "宛先の変更は準備中です", "通知メールの宛先", "この端末のプッシュ通知"]) expect(html, `${role}: ${gone}`).not.toContain(gone);
    }
  });

  it("keeps the switches the owner's", () => {
    const owner = render("OWNER");
    expect(owner).toContain("通知の種類");
    expect(owner.indexOf("通知の種類")).toBeLessThan(owner.indexOf("通知の届け先"));
    expect(owner).toContain("新しい予約・申込");
    const editor = render("EDITOR");
    expect(editor).toContain("通知の設定はオーナーが変えられます");
    expect(editor).not.toContain("新しい予約・申込");
  });
});
