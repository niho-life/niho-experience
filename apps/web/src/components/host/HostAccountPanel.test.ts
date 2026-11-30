import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountPanel } from "./HostAccountPanel";
import { HostNotificationAddress } from "./HostNotificationAddress";

vi.mock("@/lib/config", () => ({ config: { nihoWebOrigin: "https://niho.example.test" } }));
vi.mock("@/host/actions", () => ({
  cancelNotificationAddress: vi.fn(),
  requestNotificationAddress: vi.fn(),
  restoreLoginNotificationAddress: vi.fn(),
}));

describe("account surface", () => {
  it("shows the NIHO profile and management link without login email or linked-account controls", () => {
    const session = Object.assign(
      { displayName: "Aki Mori", iconUrl: "https://images.example.test/aki.png" },
      { email: "private@example.test" },
    ) as ComponentProps<typeof AccountPanel>["session"];
    const html = renderToStaticMarkup(createElement(AccountPanel, {
      session,
      niho: {
        providerId: "provider.synthetic",
        status: { linkedAtUtc: "2026-11-01T00:00:00.000Z", lastLoginAtUtc: null, linkedVia: "SETTINGS" },
        outcome: null,
      },
    }));

    expect(html).toContain("Aki Mori");
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain("NIHO アカウントを管理");
    expect(html).not.toContain("private@example.test");
    expect(html).not.toContain("結び付け");
    expect(html).not.toContain("ログアウト");
  });

  it("shows the pending notification address on the row and keeps cancel controls in the sheet", () => {
    const html = renderToStaticMarkup(createElement(HostNotificationAddress, {
      providerId: "provider.synthetic",
      labelId: "notification-email",
      initial: {
        effective: "current@example.test",
        source: "chosen",
        login: "login@example.test",
        pending: "pending@example.test",
        preview: true,
      },
    }));

    expect(html).toContain("pending@example.test の確認待ち");
    expect(html).toContain("通知メールを変更");
    expect(html).not.toContain("変更を取り消す");
    expect(html).not.toContain("login@example.test");
  });
});
