import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("./console-frame-server", () => ({ consoleShownHostId: async () => "provider-b" }));

import { HostShownHost } from "@/components/host/HostSelectedProvider";
import { restoredFromBackForwardCache } from "@/components/host/HostChosenProviderSync";
import { withShownHost } from "./shown-host";

const CONSOLE = join(__dirname, "../app/(host)/host/(console)");
/** Pages that only send the host elsewhere: they draw nothing for the frame to follow. */
const REDIRECT_ONLY = ["booking-guides/page.tsx", "home/page.tsx"];

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return pages(path);
    return name === "page.tsx" ? [relative(CONSOLE, path)] : [];
  });
}

describe("the console's pages say which host they are for (#964)", () => {
  it("draws the page with the host the console shows for this browser's choice, before the page itself", async () => {
    const Page = withShownHost(async ({ name }: { name: string }) => `page ${name}`);
    const tree = await Page({ name: "bookings" });
    expect(isValidElement(tree)).toBe(true);
    const [shown, page] = (tree as ReactElement<{ children: [ReactElement<{ providerId: string | null }>, string] }>).props.children;
    expect(shown.type).toBe(HostShownHost);
    expect(shown.props.providerId).toBe("provider-b");
    expect(page).toBe("page bookings");
  });

  it("lets a page's own redirect or not-found through", async () => {
    const Page = withShownHost(async () => { throw new Error("NEXT_REDIRECT"); });
    await expect(Page({})).rejects.toThrow("NEXT_REDIRECT");
  });

  it("wraps every page under (console) that draws a screen", () => {
    const found = pages(CONSOLE);
    expect(found.length).toBeGreaterThan(15);
    for (const page of found) {
      const source = readFileSync(join(CONSOLE, page), "utf8");
      expect(/export default withShownHost\(\w+\);/.test(source), page).toBe(!REDIRECT_ONLY.includes(page));
    }
  });

  it("asks again for a page the browser brings back from its back/forward cache", () => {
    expect(restoredFromBackForwardCache({ persisted: true })).toBe(true);
    expect(restoredFromBackForwardCache({ persisted: false })).toBe(false);
  });
});
