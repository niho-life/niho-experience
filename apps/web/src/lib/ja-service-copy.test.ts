import { describe, expect, it } from "vitest";
import { CONCIERGE_INTRO, SALES_PLAN_BASIS_POINTS, USAGE_PAGE } from "./ja-service-copy";
import { HOST_RECRUIT } from "./host-recruit";
import { BUSINESS_GUIDE } from "./group-inquiry-guide";

/** The Japanese site's usage, host and inquiry-intro copy (#565): the figures are the confirmed ones, and nothing is promised for every experience. */
const ALL = JSON.stringify({ HOST_RECRUIT: HOST_RECRUIT.ja, USAGE_PAGE, CONCIERGE_INTRO });

describe("the sales plan rates", () => {
  it("are the two plans of docs/experience-sales-plans.md, and nothing else is stated (#889)", () => {
    expect(SALES_PLAN_BASIS_POINTS).toEqual({ support: 1500, independent: 1000 });
    const stated = ALL.match(/\d+(?:\.\d+)?%/g) ?? [];
    expect([...new Set(stated)].sort()).toEqual(["10%", "15%"]);
    // 1万円の例は、料率から出す（独立 9,000円・サポート 8,500円）
    expect(HOST_RECRUIT.ja.compare.exampleIndependent).toBe("9,000円を受け取る");
    expect(HOST_RECRUIT.ja.compare.exampleSupport).toBe("8,500円を受け取る");
    expect(HOST_RECRUIT.en.compare.exampleIndependent).toBe("You receive ¥9,000");
    expect(HOST_RECRUIT.en.compare.exampleSupport).toBe("You receive ¥8,500");
  });
});

describe("the copy", () => {
  it("promises nothing that covers every experience, and shows no track record", () => {
    for (const word of ["必ず", "絶対", "100%", "全額", "24時間前まで", "保証", "実績", "事例", "お客様の声", "利用者の声", "人気"]) expect(ALL, word).not.toContain(word);
  });

  it("has the pieces the issue lists", () => {
    expect(USAGE_PAGE.guests.map((item) => item.title)).toEqual(["取消について", "実施できないとき", "天気について", "連絡とお支払い"]);
    expect(USAGE_PAGE.hosts.map((item) => item.title)).toEqual(["売り方は、体験ごとに選べます", "窓口は、売り方で決まります", "取消の扱いは、体験ごとに決めます", "お金が届く日"]);
    expect(CONCIERGE_INTRO.examples).toHaveLength(6);
    expect(CONCIERGE_INTRO.steps).toHaveLength(4);
  });

  it("reads the consultation fees from the same constants as the business and school pages", () => {
    expect(CONCIERGE_INTRO.fees).toBe(BUSINESS_GUIDE.fees);
    const text = JSON.stringify(CONCIERGE_INTRO.fees);
    expect(text).toContain("5,000円〜");
    expect(text).toContain("30,000円〜");
  });
});
