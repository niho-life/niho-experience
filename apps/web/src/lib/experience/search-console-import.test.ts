import { describe, expect, it, vi } from "vitest";
import { experiencePageFilter, notConnectedDetail, runSearchConsoleImport, searchAnalyticsRowsOf, searchImportWindow, type SearchAnalyticsAnswer } from "./search-console-import";

const PROPERTY = "https://travel.niho.life/";
const NOW = new Date("2026-12-02T03:00:00.000Z");

function repository() {
  return {
    replaceDays: vi.fn(async (input: { pages: readonly unknown[]; queries: readonly unknown[] }) => ({ pageRows: input.pages.length, queryRows: input.queries.length })),
    markUnavailable: vi.fn(async () => ({ firstToday: true })),
    deleteBefore: vi.fn(async () => 3),
  };
}

describe("the days taken each time (#950)", () => {
  it("takes the ten days up to yesterday again (GSC settles 2-3 days late) and keeps two years", () => {
    expect(searchImportWindow(NOW)).toEqual({ from: "2026-11-22", to: "2026-12-01", keepFrom: "2024-12-02" });
  });

  it("asks GSC for the experience pages of this property only, in either language", () => {
    const filter = new RegExp(experiencePageFilter(PROPERTY));
    for (const page of ["https://travel.niho.life/experiences/tea-walk", "https://travel.niho.life/ja/experiences/tea-walk/", "https://travel.niho.life/experiences/tea-walk?x=1"]) expect(filter.test(page), page).toBe(true);
    for (const page of ["https://travel.niho.life/guides/tea", "https://travel.niho.life/experiences", "https://travel-niho.life/experiences/tea", "https://travel.niho.life/experiences/tea/book"]) expect(filter.test(page), page).toBe(false);
  });
});

describe("importing", () => {
  it("asks for the days, the pages and the search words, and replaces those days with them", async () => {
    const asked: Record<string, unknown>[] = [];
    const answers: Record<string, SearchAnalyticsAnswer> = {
      date: { kind: "rows", rows: [{ keys: ["2026-11-28"], clicks: 1, impressions: 10, position: 3 }, { keys: ["2026-11-29"], clicks: 1, impressions: 10, position: 3 }] },
      "date,page": { kind: "rows", rows: [{ keys: ["2026-11-29", "https://travel.niho.life/experiences/tea-walk"], clicks: 2, impressions: 20, position: 4 }, { keys: ["2026-01-01", "https://travel.niho.life/experiences/tea-walk"], clicks: 9, impressions: 9, position: 1 }] },
      "date,page,query": { kind: "rows", rows: [{ keys: ["2026-11-29", "https://travel.niho.life/experiences/tea-walk", "kamakura tea"], clicks: 1, impressions: 8, position: 4 }] },
    };
    const repo = repository();
    const outcome = await runSearchConsoleImport({
      repository: repo, property: PROPERTY, now: NOW, log: vi.fn(),
      query: async (body) => { asked.push(body); return answers[(body.dimensions as string[]).join(",")]!; },
    });
    expect(outcome).toEqual({ status: "imported", from: "2026-11-22", to: "2026-12-01", dataThrough: "2026-11-29", pageRows: 1, queryRows: 1, deleted: 3 });
    expect(asked.map((body) => body.dimensions)).toEqual([["date"], ["date", "page"], ["date", "page", "query"]]);
    expect(asked[1]).toMatchObject({ startDate: "2026-11-22", endDate: "2026-12-01", type: "web", dataState: "final", rowLimit: 25_000, startRow: 0 });
    expect(asked[1]!.dimensionFilterGroups).toEqual([{ filters: [{ dimension: "page", operator: "includingRegex", expression: experiencePageFilter(PROPERTY) }] }]);
    expect(asked[0]).not.toHaveProperty("dimensionFilterGroups");
    // A row outside the days asked for is not kept (it would replace nothing).
    expect(repo.replaceDays).toHaveBeenCalledWith(expect.objectContaining({
      from: "2026-11-22", to: "2026-12-01", dataThrough: "2026-11-29", nowUtc: NOW.toISOString(),
      pages: [{ day: "2026-11-29", page: "https://travel.niho.life/experiences/tea-walk", impressions: 20, clicks: 2, position: 4 }],
      queries: [{ day: "2026-11-29", page: "https://travel.niho.life/experiences/tea-walk", query: "kamakura tea", impressions: 8, clicks: 1, position: 4 }],
    }));
    expect(repo.deleteBefore).toHaveBeenCalledWith("2024-12-02");
  });

  it("reads on while GSC has more rows than one answer holds", async () => {
    const full = Array.from({ length: 25_000 }, (_, index) => ({ keys: ["2026-11-29", `https://travel.niho.life/experiences/e${index}`], clicks: 0, impressions: 1, position: 1 }));
    const starts: unknown[] = [];
    const repo = repository();
    await runSearchConsoleImport({
      repository: repo, property: PROPERTY, now: NOW, log: vi.fn(),
      query: async (body) => {
        if ((body.dimensions as string[]).join() !== "date,page") return { kind: "rows", rows: [] };
        starts.push(body.startRow);
        return { kind: "rows", rows: body.startRow === 0 ? full : full.slice(0, 3) };
      },
    });
    expect(starts).toEqual([0, 25_000]);
    expect(repo.replaceDays.mock.calls[0]![0].pages).toHaveLength(25_003);
  });

  it("ends quietly while the account is not added (or the API is off): the state is kept, a line once a day, nothing replaced", async () => {
    const repo = repository();
    const log = vi.fn();
    const outcome = await runSearchConsoleImport({ repository: repo, property: PROPERTY, now: NOW, log, query: async () => ({ kind: "not_connected", detail: "PERMISSION" }) });
    expect(outcome).toEqual({ status: "not_connected", detail: "PERMISSION" });
    expect(repo.markUnavailable).toHaveBeenCalledWith({ property: PROPERTY, status: "NOT_CONNECTED", detail: "PERMISSION", nowUtc: NOW.toISOString() });
    expect(log).toHaveBeenCalledWith("search_console_not_connected", "PERMISSION");
    expect(repo.replaceDays).not.toHaveBeenCalled();
    // Later the same day: no second line.
    repo.markUnavailable.mockResolvedValueOnce({ firstToday: false });
    await runSearchConsoleImport({ repository: repo, property: PROPERTY, now: NOW, log, query: async () => ({ kind: "not_connected", detail: "PERMISSION" }) });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("records a failure (GSC not answering) without touching the days kept", async () => {
    const repo = repository();
    let call = 0;
    const outcome = await runSearchConsoleImport({
      repository: repo, property: PROPERTY, now: NOW, log: vi.fn(),
      query: async () => (++call === 1 ? { kind: "rows", rows: [] } : { kind: "failed", detail: "UNAVAILABLE" }),
    });
    expect(outcome).toEqual({ status: "failed", detail: "UNAVAILABLE" });
    expect(repo.markUnavailable).toHaveBeenCalledWith(expect.objectContaining({ status: "FAILED", detail: "UNAVAILABLE" }));
    expect(repo.replaceDays).not.toHaveBeenCalled();
    expect(repo.deleteBefore).not.toHaveBeenCalled();
  });
});

describe("reading GSC's answers", () => {
  it("reads rows, an answer without rows as none, and refuses a shape it does not know", () => {
    expect(searchAnalyticsRowsOf({ rows: [{ keys: ["2026-11-29"], clicks: 1, impressions: 2, ctr: 0.5, position: 3.5 }], responseAggregationType: "byPage" }))
      .toEqual([{ keys: ["2026-11-29"], clicks: 1, impressions: 2, position: 3.5 }]);
    expect(searchAnalyticsRowsOf({ responseAggregationType: "byProperty" })).toEqual([]);
    for (const bad of [null, "x", { rows: "x" }, { rows: [{ keys: [1], clicks: 1, impressions: 1, position: 1 }] }, { rows: [{ keys: ["a"], clicks: -1, impressions: 1, position: 1 }] }]) {
      expect(searchAnalyticsRowsOf(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("tells an API that is off apart from an account that is not added", () => {
    expect(notConnectedDetail('{"error":{"code":403,"status":"PERMISSION_DENIED","details":[{"reason":"SERVICE_DISABLED"}]}}')).toBe("API_DISABLED");
    expect(notConnectedDetail('{"error":{"message":"Search Console API has not been used in project 1 before or it is disabled."}}')).toBe("API_DISABLED");
    expect(notConnectedDetail('{"error":{"code":403,"message":"User does not have sufficient permission for site."}}')).toBe("PERMISSION");
  });
});
