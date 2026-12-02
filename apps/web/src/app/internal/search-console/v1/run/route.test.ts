import { beforeEach, describe, expect, it, vi } from "vitest";

/** The Search Console import's trigger (#950) with a synthetic Google identity, repository and Search Console. */
const mocks = vi.hoisted(() => ({
  config: {
    siteUrl: "https://travel.niho.life",
    searchConsoleJobEnabled: true,
    searchConsoleJobAudience: "https://travel.niho.life/internal/search-console/v1/run",
    searchConsoleJobServiceAccountEmail: "experience-jobs@niho-app-prd.iam.gserviceaccount.com",
  },
  verifyIdToken: vi.fn(),
  getAccessToken: vi.fn(),
  repository: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: mocks.config }));
vi.mock("@/lib/experience/store-server", () => ({ searchConsoleRepository: mocks.repository }));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class { verifyIdToken = mocks.verifyIdToken; },
  GoogleAuth: class { getClient = async () => ({ getAccessToken: mocks.getAccessToken }); },
}));

import * as route from "./route";

const URL = "https://travel.niho.life/internal/search-console/v1/run";
const post = (headers: Record<string, string> = { authorization: "Bearer synthetic.jwt.token" }) => route.POST(new Request(URL, { method: "POST", headers }));
const payload = (overrides: Record<string, unknown> = {}) => ({
  getPayload: () => ({
    iss: "https://accounts.google.com", aud: mocks.config.searchConsoleJobAudience, email: mocks.config.searchConsoleJobServiceAccountEmail,
    email_verified: true, exp: Math.floor(Date.now() / 1000) + 300, iat: Math.floor(Date.now() / 1000), sub: "service-synthetic", ...overrides,
  }),
});
const repo = {
  replaceDays: vi.fn(async () => ({ pageRows: 0, queryRows: 0 })),
  markUnavailable: vi.fn(async () => ({ firstToday: true })),
  deleteBefore: vi.fn(async () => 0),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.searchConsoleJobEnabled = true;
  mocks.verifyIdToken.mockResolvedValue(payload());
  mocks.getAccessToken.mockResolvedValue({ token: "synthetic-access-token" });
  mocks.repository.mockReturnValue(repo);
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockImplementation(async () => new Response(JSON.stringify({ rows: [] }), { status: 200 }));
});

describe("POST /internal/search-console/v1/run", () => {
  it("exports POST only, and is a 404 while the switch is off", async () => {
    expect(Object.keys(route).filter((name) => name !== "dynamic")).toEqual(["POST"]);
    mocks.config.searchConsoleJobEnabled = false;
    expect((await post()).status).toBe(404);
  });

  it("answers only Cloud Scheduler's call as the jobs account to this exact URL", async () => {
    expect((await post({})).status).toBe(401);
    mocks.verifyIdToken.mockResolvedValue(payload({ email: "someone-else@niho-app-prd.iam.gserviceaccount.com" }));
    expect((await post()).status).toBe(401);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("reads Search Console as the service's own account (no key), for the site's property", async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "imported" });
    const [url, init] = mocks.fetch.mock.calls[0]!;
    expect(url).toBe("https://searchconsole.googleapis.com/webmasters/v3/sites/https%3A%2F%2Ftravel.niho.life%2F/searchAnalytics/query");
    expect((init as RequestInit).headers).toMatchObject({ authorization: "Bearer synthetic-access-token" });
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("ends as a success, quietly, while the account is not added to Search Console", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ error: { code: 403, message: "User does not have sufficient permission for site." } }), { status: 403 }));
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "not_connected", detail: "PERMISSION" });
    expect(repo.markUnavailable).toHaveBeenCalledWith(expect.objectContaining({ property: "https://travel.niho.life/", status: "NOT_CONNECTED", detail: "PERMISSION" }));
    expect(info).toHaveBeenCalledTimes(1);
    expect(String(info.mock.calls[0]![0])).not.toMatch(/token|Bearer/i);
    info.mockRestore();
  });

  it("is a 503 (Cloud Scheduler tries again) when Search Console or the token does not answer", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.fetch.mockResolvedValue(new Response("busy", { status: 503 }));
    expect((await post()).status).toBe(503);
    mocks.getAccessToken.mockRejectedValue(new Error("metadata server unavailable"));
    expect((await post()).status).toBe(503);
    expect(repo.markUnavailable).toHaveBeenCalledWith(expect.objectContaining({ status: "FAILED", detail: "UNAVAILABLE" }));
    warn.mockRestore();
  });
});
