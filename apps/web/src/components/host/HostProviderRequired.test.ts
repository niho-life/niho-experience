import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ pathname: "/host/experiences/tea-walk/edit" }));
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname, useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

import { PROVIDER_REQUIRED_MESSAGE, PROVIDER_SWITCH_PATH } from "@/lib/host/api-path";
import type { HostConsoleChoice } from "@/lib/host/providers";
import { HostConsoleChoices } from "./HostNav";
import { HostErrorMessage, HostProviderRequiredNotice } from "./HostProviderRequired";

const hosts: HostConsoleChoice[] = [
  { kind: "MEMBER", id: "provider-one", displayName: "合成の台所", memberRole: "OWNER" },
  { kind: "MEMBER", id: "provider-two", displayName: "合成の工房", memberRole: "EDITOR" },
  { kind: "OPERATOR", id: "op-1", displayName: "合成の担当", memberRole: null },
];
const render = (node: Parameters<typeof createElement>[0] extends never ? never : ReturnType<typeof createElement>, choices: readonly HostConsoleChoice[] = hosts) =>
  renderToStaticMarkup(createElement(HostConsoleChoices, { value: choices }, node)).replace(/<!-- -->/g, "");

describe("「ホストを選んでください」 names the hosts on the spot (#868)", () => {
  it("links each of the person's hosts to this same screen for that host, and not a product operator's choice", () => {
    state.pathname = "/host/experiences/tea-walk/edit";
    const html = render(createElement(HostProviderRequiredNotice));
    expect(html).toContain(PROVIDER_REQUIRED_MESSAGE);
    expect(html).toContain('href="/host/experiences?providerId=provider-one"');
    expect(html).toContain('href="/host/experiences?providerId=provider-two"');
    expect(html).toContain("合成の台所");
    expect(html).not.toContain("合成の担当");
    expect(html).not.toContain("account-providers");
  });

  it("keeps a plain screen's own path", () => {
    state.pathname = "/host/seller";
    expect(render(createElement(HostProviderRequiredNotice))).toContain('href="/host/seller?providerId=provider-one"');
  });

  it("leads to メニュー where the console's hosts are not known, never to the removed account list", () => {
    const html = render(createElement(HostProviderRequiredNotice), []);
    expect(html).toContain(`href="${PROVIDER_SWITCH_PATH}"`);
    expect(PROVIDER_SWITCH_PATH).toBe("/host/menu");
    expect(html).toContain("ホストを選ぶ");
  });

  it("adds the hosts only to that message, in a line of text that stays valid inside a paragraph", () => {
    const other = render(createElement("p", null, createElement(HostErrorMessage, { text: "保存できませんでした。" })));
    expect(other).toBe("<p>保存できませんでした。</p>");
    expect(render(createElement("p", null, createElement(HostErrorMessage, { text: PROVIDER_REQUIRED_MESSAGE })))).not.toContain("<ul");
  });
});
