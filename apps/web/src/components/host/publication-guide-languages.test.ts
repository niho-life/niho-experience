import { describe, expect, it } from "vitest";
import { blankGuideText, comparableGuide, englishProblem, GUIDE_MISSING_WHILE_OPEN, guideForSave, guideLanguageNote, hasEnglishText, type GuideWithEnglish } from "./publication-guide-languages";

const japanese: GuideWithEnglish = { ...blankGuideText(), collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", itemsToBring: ["水筒", " ", ""], mapUrl: " ", photoAssetId: "p1" };
const english = { ...blankGuideText(), collectionOverview: "Blue flag", address: "1-2-3 Kamakura", itemsToBring: ["Water bottle", ""] };

describe("集合案内の日英 (#887)", () => {
  it("counts an English set as written only when something is in it", () => {
    expect(hasEnglishText(undefined)).toBe(false);
    expect(hasEnglishText(blankGuideText())).toBe(false);
    expect(hasEnglishText({ ...blankGuideText(), address: "   ", itemsToBring: [" "] })).toBe(false);
    expect(hasEnglishText({ ...blankGuideText(), itemsToBring: ["Water"] })).toBe(true);
    expect(hasEnglishText(english)).toBe(true);
  });

  it("says what is missing when the English set has words but no meeting-place name, which the server would refuse", () => {
    expect(englishProblem(undefined)).toBeNull();
    expect(englishProblem(blankGuideText())).toBeNull();
    expect(englishProblem({ ...blankGuideText(), address: "1-2-3 Kamakura" })).toContain("英語の「集合場所の目印」を入れてください");
    expect(englishProblem(english)).toBeNull();
  });

  it("does not count writing and then clearing the English set as a change", () => {
    expect(comparableGuide({ ...japanese, en: blankGuideText() })).toEqual(japanese);
    expect(comparableGuide({ ...japanese, en: { ...blankGuideText(), address: " " } })).toEqual(japanese);
    expect(comparableGuide({ ...japanese, en: english })).toEqual({ ...japanese, en: english });
  });

  it("saves `en: null` while the English set is empty (it says it has none, so a cleared set is removed), and trims the lists", () => {
    const none = guideForSave({ ...japanese, en: blankGuideText() });
    expect(none.en).toBeNull();
    expect(none).toMatchObject({ mapUrl: null, itemsToBring: ["水筒"] });
    // A guide that never had one says so too: the server keeps nothing it does not have.
    expect(guideForSave(japanese).en).toBeNull();
    const both = guideForSave({ ...japanese, en: english });
    expect(both.en).toEqual({ ...english, itemsToBring: ["Water bottle"] });
    expect(Object.keys(both.en!).sort()).toEqual(["accessInstructions", "address", "collectionOverview", "entranceInstructions", "itemsToBring", "weatherPlan"]);
    // Only the English set can be sent apart from the Japanese one: the Japanese words stay as they were.
    expect(both.collectionOverview).toBe(japanese.collectionOverview);
  });

  it("tells the host what each language's guest will read", () => {
    expect(guideLanguageNote("en", undefined)).toContain("日本語のまま出ます");
    // 旅行者のページとメールが実際に添える文と同じ（予約ページ・メールの文を変えるときは、ここも）。
    expect(guideLanguageNote("en", undefined)).toContain("These details are shown in the language your host wrote them in.");
    // 添えるのは、出す言葉に日本語の文字（かな・漢字）があるときだけ（予約ページとメールの判定。英語で書かれた案内には添えない）。
    expect(guideLanguageNote("en", undefined)).toContain("日本語の文字が含まれるときだけ");
    expect(guideLanguageNote("en", english)).toContain("日本語の住所も並べて出します");
    expect(guideLanguageNote("ja", undefined)).toContain("英語の旅行者には、この日本語のまま出ます");
    expect(guideLanguageNote("ja", english)).toBe("日本語の旅行者には、この日本語の案内が出ます。");
    expect(GUIDE_MISSING_WHILE_OPEN).toContain("入れると、確定した人にすぐ見えます");
    expect(GUIDE_MISSING_WHILE_OPEN).toContain("受付を始める条件ではありません");
  });
});
