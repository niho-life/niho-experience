import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/host/home", useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

import { AccountAvatar } from "./ui";

const render = (account: { displayName: string; iconUrl: string | null }) => renderToStaticMarkup(createElement(AccountAvatar, { account }));

describe("the account's face (#859)", () => {
  it("is the photo with no referrer when there is one", () => {
    const html = render({ displayName: "Aki Mori", iconUrl: "https://images.example.test/aki.png" });
    expect(html).toContain('<img src="https://images.example.test/aki.png"');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('alt=""');
  });

  it("is the initial of the name without a photo", () => {
    const html = render({ displayName: "Aki Mori", iconUrl: null });
    expect(html).toContain(">A<");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<svg");
  });

  it("is a person's glyph, never ア or ?, with neither a name nor a photo", () => {
    const html = render({ displayName: "", iconUrl: null });
    expect(html).toContain("<svg");
    expect(html).not.toContain(">ア<");
    expect(html).not.toContain(">?<");
    expect(html).not.toContain("<img");
  });
});
