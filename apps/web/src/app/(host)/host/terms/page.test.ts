import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ config: { hostConsoleEnabled: true, hostSelfRegistrationEnabled: true } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: state.config }));
vi.mock("@/lib/host/server", () => ({ requireHostConsole: () => undefined }));
vi.mock("@/components/host/HostEntrance", () => ({ HostEntranceHeader: () => null }));

import HostTermsPage from "./page";
import { HOST_TERMS_VERSION } from "@/lib/host/host-terms";

describe("ホスト規約のページ（#890 10）", () => {
  it("版の文字列は見せず、改定日で言う。規約の文面は今のまま出す", () => {
    const html = renderToStaticMarkup(HostTermsPage());
    expect(html).toContain("2026年11月30日 改定");
    expect(html).not.toContain(HOST_TERMS_VERSION);
    expect(html).not.toMatch(/host-registration-\d/);
    expect(html).toContain("ホスト規約");
  });

  it("プライバシーポリシーのリンクは日本語のページへ（#892。文面は変えない）", () => {
    const html = renderToStaticMarkup(HostTermsPage());
    expect(html).toMatch(/<a href="\/ja\/privacy"[^>]*>プライバシーポリシー<\/a>/);
    expect(html).not.toContain('href="/privacy"');
  });
});
