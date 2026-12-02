import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HOST_CONSOLE_SECTIONS, hostProviderCookieOptions, hostProviderLinkRedirect, isHostConsolePage } from "./chosen-provider";
import { hostCalendarExperiencePath } from "./routes";

describe("the host this browser chose (#964)", () => {
  it("covers every console screen, and no route handler that reads ?providerId= itself", () => {
    const consoleDir = join(__dirname, "../../app/(host)/host/(console)");
    const screens = readdirSync(consoleDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    // カレンダー is the one screen whose path also has route handlers below it: it is matched exactly.
    expect([...HOST_CONSOLE_SECTIONS, "calendar"].sort()).toEqual(screens.sort());
    for (const screen of screens) expect(isHostConsolePage(`/host/${screen}`), screen).toBe(true);
    expect(isHostConsolePage("/host/experiences/p-1/embed")).toBe(true);
    expect(isHostConsolePage("/host/preparations/review")).toBe(true);
    for (const path of ["/host", "/host/", "/host/api/badges", "/host/auth/login", "/host/calendar/google/connect", "/host/calendar/data", "/host/invitations/x", "/host/launch", "/host/start", "/write", "/experiences/x"]) {
      expect(isHostConsolePage(path), path).toBe(false);
    }
  });

  it("takes ?providerId= out of the address and keeps everything else", () => {
    const redirect = hostProviderLinkRedirect(new URL("https://site.test/host/calendar?providerId=provider-a&view=month"));
    expect(redirect?.providerId).toBe("provider-a");
    expect(`${redirect?.location.pathname}${redirect?.location.search}`).toBe("/host/calendar?view=month");
    expect(hostProviderLinkRedirect(new URL("https://site.test/host/calendar?view=month"))).toBeNull();
    expect(hostProviderLinkRedirect(new URL("https://site.test/host/api/badges?providerId=provider-a"))).toBeNull();
    expect(redirect?.asked).toBe("provider-a");
    // A value that is not a host id chooses nothing and is marked as asked for (the page says it could not be opened).
    expect(hostProviderLinkRedirect(new URL("https://site.test/host/menu?providerId=%2E%2E%2F"))).toMatchObject({ providerId: null, asked: "!" });
    // An empty or doubled value is only taken out.
    expect(hostProviderLinkRedirect(new URL("https://site.test/host/menu?providerId=a&providerId=b"))).toMatchObject({ providerId: null, asked: null });
    const empty = hostProviderLinkRedirect(new URL("https://site.test/host/menu?providerId=&x=1"));
    expect(empty).toMatchObject({ providerId: null, asked: null });
    expect(empty?.location.search).toBe("?x=1");
  });

  it("is a long-lived preference the browser's scripts cannot read, sent only to the console", () => {
    expect(hostProviderCookieOptions()).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/host", maxAge: 365 * 24 * 60 * 60 });
    expect(hostProviderCookieOptions(15)).toMatchObject({ path: "/host", maxAge: 15 });
  });

  it("names the host on a link to カレンダー for an experience, so the calendar never guesses it (#964)", () => {
    expect(hostCalendarExperiencePath("provider-a", "p/1")).toBe("/host/calendar?providerId=provider-a&experience=p%2F1");
    expect(hostCalendarExperiencePath(null, "p1")).toBe("/host/calendar?experience=p1");
  });
});
