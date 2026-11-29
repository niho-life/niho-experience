import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ hostSelfRegistrationEnabled: false, groupInquiryEnabled: true, nihoWriterEnabled: false }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config }));
vi.mock("@/lib/host/support-settings-server", () => ({ isHostSupportSettingsPreview: () => false, isHostSupportSettingsEnabled: () => false }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error(href); } }));

import HostRegisterPage from "./page";

describe("/host/register (#712)", () => {
  it("shows listing guidance before the new registration opens", () => {
    const html = renderToStaticMarkup(createElement(HostRegisterPage));
    expect(html).toContain("/ja/inquiry?type=listing&amp;from=listing");
  });

  it("sends an old link to the current registration page after opening", () => {
    config.hostSelfRegistrationEnabled = true;
    expect(() => HostRegisterPage()).toThrow("/host/start");
  });
});
