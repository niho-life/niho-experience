import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SITE = "https://experience.example.test";
const state = vi.hoisted(() => ({ context: null as Record<string, unknown> | null, asked: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { hostConsoleEnabled: true } }));
vi.mock("@/lib/host/server", async () => {
  const { NextResponse } = await import("next/server");
  return {
    siteOrigin: () => SITE,
    hostNotFound: () => new NextResponse(null, { status: 404 }),
    noStoreJson: (body: unknown, status = 200) => NextResponse.json(body, { status }),
  };
});
vi.mock("@/lib/experience/calendar-actor", () => ({
  resolveCalendarContext: async (query: unknown, options: unknown) => { state.asked.push([query, options]); return state.context; },
}));

import { POST } from "./route";

const post = (body: unknown, headers: Record<string, string> = {}) => POST(new NextRequest(`${SITE}/host/api/chosen-provider`, {
  method: "POST",
  headers: { origin: SITE, "sec-fetch-site": "same-origin", "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
}));
const cookies = (response: Response) => new Map(response.headers.getSetCookie().map((header) => [header.slice(0, header.indexOf("=")), header] as const));

beforeEach(() => {
  state.context = { choice: { kind: "MEMBER", id: "provider-b" }, providerNotFound: false };
  state.asked = [];
});

describe("writing back the host a page opened (#964)", () => {
  it("keeps a host this person may open as the chosen one and as the one before it, and drops the link's mark", async () => {
    const response = await post({ providerId: "provider-b" });
    expect(response.status).toBe(204);
    expect(state.asked).toEqual([[{ providerId: "provider-b" }, { chosen: false }]]);
    const set = cookies(response);
    expect(set.get("niho_host_provider")).toMatch(/^niho_host_provider=provider-b; Path=\/host;.*HttpOnly/);
    expect(set.get("niho_host_provider_prev")).toMatch(/^niho_host_provider_prev=provider-b; Path=\/host;/);
    expect(set.get("niho_host_provider_asked")).toMatch(/Max-Age=0/);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("writes nothing for a host this person cannot open, a malformed call, another site, or a signed-out browser", async () => {
    state.context = { choice: { kind: "MEMBER", id: "provider-a" }, providerNotFound: true };
    expect((await post({ providerId: "someone-else" })).status).toBe(404);
    state.context = { choice: { kind: "MEMBER", id: "provider-b" }, providerNotFound: false };
    for (const body of [{}, { providerId: "../admin" }, { providerId: "provider-b", extra: 1 }, "not json", ["provider-b"]]) {
      const response = await post(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.headers.getSetCookie(), JSON.stringify(body)).toEqual([]);
    }
    expect((await post({ providerId: "provider-b" }, { origin: "https://elsewhere.example", "sec-fetch-site": "cross-site" })).status).toBe(403);
    state.context = null;
    expect((await post({ providerId: "provider-b" })).status).toBe(401);
  });
});
