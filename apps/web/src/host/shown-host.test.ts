import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ adopted: undefined as string | null | undefined, writeBack: null as string | null }));
vi.mock("./console-frame-server", () => ({ consoleShownHostId: async () => "provider-b" }));
vi.mock("./adopted-host-server", () => ({ adoptedHost: () => state.adopted }));
vi.mock("@/lib/host/chosen-provider-server", () => ({ choiceToWriteBack: async (id: string | null) => (state.writeBack === id ? id : null) }));

import { HostChoiceWriteBack, HostShownHost } from "@/components/host/HostSelectedProvider";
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
  const parts = (tree: unknown) => (tree as ReactElement<{ children: [ReactElement<{ providerId: string | null }>, ReactElement<{ providerId: string }> | null, string] }>).props.children;

  it("tells the frame the host the page itself opened: a member screen reached with an operator's host chosen has the member host's frame", async () => {
    state.adopted = "provider-a";
    state.writeBack = null;
    const tree = await withShownHost(async ({ name }: { name: string }) => `page ${name}`)({ name: "experiences" });
    expect(isValidElement(tree)).toBe(true);
    const [shown, writeBack, page] = parts(tree);
    expect(shown.type).toBe(HostShownHost);
    expect(shown.props.providerId).toBe("provider-a");
    expect(writeBack).toBeNull();
    expect(page).toBe("page experiences");
  });

  it("falls back to the host the console shows for this browser's choice when the page opened none through the helpers", async () => {
    state.adopted = undefined;
    const [shown] = parts(await withShownHost(async () => "page")({}));
    expect(shown.props.providerId).toBe("provider-b");
  });

  it("writes the opened host back as the chosen one when the cookies do not say it yet (after a link)", async () => {
    state.adopted = "provider-a";
    state.writeBack = "provider-a";
    const [, writeBack] = parts(await withShownHost(async () => "page")({}));
    expect(writeBack?.type).toBe(HostChoiceWriteBack);
    expect(writeBack?.props.providerId).toBe("provider-a");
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
