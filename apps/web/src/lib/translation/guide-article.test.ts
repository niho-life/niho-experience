import { describe, expect, it } from "vitest";
import type { Translator } from "./anthropic";
import { GUIDE_CHUNK_CHARACTERS, GUIDE_MAX_CHUNKS, guideBlocks, guideShape, guideShapeMismatch, guidePhotoIds, remapGuidePhotos, splitGuideMarkdown, translateGuideArticle } from "./guide-article";

/** The article's translation (#928): synthetic text only; the translator is a stub, so nothing leaves the test. */
const PHOTO = "0f8fad5b-d9cb-4469-a165-70867728950e";
const JA = [
  "## 雨の日の鎌倉", "", "雨の日は、屋根の下で過ごせる場所がいいです。[詳しくは](https://example.test/rain)。", "",
  `![石畳の道](niho-guide-asset:${PHOTO})`, "",
  ":::note", "傘は貸し出しがあります。", "", "[CONFIRM: 貸出の時間を確かめる]", ":::", "",
  "| 場所 | 時間 |", "| --- | --- |", "| 茶室 | 10時 |", "",
  "- 一つ目", "- 二つ目", "",
  "### 帰り道", "", "駅までは歩いて十分です。",
].join("\n");
const EN = [
  "## Kamakura on a rainy day", "", "On a rainy day, a place under a roof is best. [More here](https://example.test/rain).", "",
  `![A stone path](niho-guide-asset:${PHOTO})`, "",
  ":::note", "Umbrellas can be borrowed.", "", "[CONFIRM: check the lending hours]", ":::", "",
  "| Place | Time |", "| --- | --- |", "| Tea room | 10:00 |", "",
  "- First", "- Second", "",
  "### On the way back", "", "The station is a ten-minute walk.",
].join("\n");

describe("an article's blocks and chunks", () => {
  it("keeps a note (with its blank line) and a table whole, and cuts only between blocks", () => {
    const blocks = guideBlocks(JA);
    expect(blocks).toHaveLength(8);
    expect(blocks[3]).toContain("[CONFIRM: 貸出の時間を確かめる]");
    expect(blocks[4]).toBe("| 場所 | 時間 |\n| --- | --- |\n| 茶室 | 10時 |");
    // A small limit makes many chunks; none cuts a block, and in order they are the article again.
    const chunks = splitGuideMarkdown(JA, 60);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.join("\n\n")).toBe(guideBlocks(JA).join("\n\n"));
    for (const chunk of chunks) expect(chunk.split("\n").filter((line) => line.trim() === ":::note").length).toBe(chunk.split("\n").filter((line) => line.trim() === ":::").length);
    expect(splitGuideMarkdown(JA)).toHaveLength(1);
    expect(splitGuideMarkdown("")).toEqual([]);
    expect(GUIDE_CHUNK_CHARACTERS).toBeGreaterThan(1000);
  });
});

describe("the shape of a translation", () => {
  it("is the same for the same article in another language, and says where it differs", () => {
    expect(guideShapeMismatch(JA, EN)).toBeNull();
    expect(guideShape(JA).photos).toEqual([PHOTO]);
    expect(guidePhotoIds(`${JA}\n\n![x](niho-guide-asset:${PHOTO})`)).toEqual([PHOTO]);
    expect(guideShapeMismatch(JA, EN.replace("### On the way back", "## On the way back"))).toBe("blocks");
    expect(guideShapeMismatch(JA, EN.replace("| Tea room | 10:00 |", "| Tea room | 10:00 | extra |"))).toBe("blocks");
    expect(guideShapeMismatch(JA, EN.replace(":::note\n", "").replace("\n:::", ""))).toBe("blocks");
    expect(guideShapeMismatch(JA, EN.replace(PHOTO, "11111111-d9cb-4469-a165-70867728950e"))).toBe("photos");
    expect(guideShapeMismatch(JA, EN.replace("https://example.test/rain", "https://example.test/other"))).toBe("links");
    expect(guideShapeMismatch(JA, EN.replace("[CONFIRM: check the lending hours]", "check the lending hours"))).toBe("confirm");
    expect(guideShapeMismatch(JA, `${EN}\n\nAn extra paragraph.`)).toBe("blocks");
  });

  it("puts each photo's copy in the text, and leaves an id it has no copy for", () => {
    const copy = "22222222-d9cb-4469-a165-70867728950e";
    expect(remapGuidePhotos(EN, new Map([[PHOTO, copy]]))).toContain(`![A stone path](niho-guide-asset:${copy})`);
    expect(remapGuidePhotos(EN, new Map())).toBe(EN);
  });
});

/** A translator that answers each request by the table of its markdown's first line, in the order asked. */
function stub(answers: readonly (string | { ok: false; failure: "unavailable" | "refused" | "unusable" })[]): { translator: Translator; asked: string[] } {
  const asked: string[] = [];
  let index = 0;
  const translator: Translator = async (request) => {
    asked.push(String((request.messages[0] as { content: string }).content));
    const answer = answers[index++];
    if (answer === undefined) return { ok: false, failure: "unavailable" };
    return typeof answer === "string" ? { ok: true, text: answer } : answer;
  };
  return { translator, asked };
}
const reply = (markdown: string, extra: Record<string, string> = { title: "Kamakura in the rain", description: "How to spend a rainy day.", coverAlt: "Kamakura in the rain" }) => JSON.stringify({ ...extra, markdown });
const source = { language: "ja" as const, title: "雨の日の鎌倉", description: "雨の日の過ごし方。", coverAlt: "雨の鎌倉", markdown: JA };

describe("translating an article", () => {
  it("returns the title, description, cover text and text of the other language, asking once for a short article", async () => {
    const { translator, asked } = stub([reply(EN)]);
    const result = await translateGuideArticle(translator, source);
    expect(result).toEqual({ ok: true, translation: { title: "Kamakura in the rain", description: "How to spend a rainy day.", coverAlt: "Kamakura in the rain", markdown: EN } });
    expect(asked).toHaveLength(1);
    // The request carries the article as data (the system prompt keeps the rules), and the first one holds the title.
    const request = JSON.parse(asked[0]!) as Record<string, string>;
    expect(Object.keys(request).sort()).toEqual(["coverAlt", "description", "markdown", "title"]);
  });

  it("translates a long article in chunks, in order, with the title in the first request only", async () => {
    const paragraphs = Array.from({ length: 6 }, (_, index) => `段落${index}。${"あ".repeat(2000)}`);
    const long = { ...source, markdown: paragraphs.join("\n\n") };
    const chunks = splitGuideMarkdown(long.markdown);
    expect(chunks.length).toBeGreaterThan(1);
    const { translator, asked } = stub(chunks.map((chunk, index) => reply(chunk.replaceAll("あ", "a").replace(/段落(\d)。/, "Paragraph $1. "), index === 0 ? { title: "T", description: "D", coverAlt: "C" } : {})));
    const result = await translateGuideArticle(translator, long);
    expect(result.ok).toBe(true);
    expect(asked).toHaveLength(chunks.length);
    expect(Object.keys(JSON.parse(asked[1]!) as object)).toEqual(["markdown"]);
    expect(result.ok && result.translation.markdown.split("\n\n")).toHaveLength(6);
  });

  it("makes nothing of an answer that is not the article's shape, not JSON, too long a title, or an unavailable translator", async () => {
    expect(await translateGuideArticle(stub([reply(EN.replace("### On the way back", "## On the way back"))]).translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub(["not json"]).translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub([JSON.stringify({ markdown: EN })]).translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub([reply(EN, { title: "x".repeat(111), description: "D", coverAlt: "C" })]).translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub([reply(EN, { title: "T", description: "d".repeat(161), coverAlt: "C" })]).translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub([{ ok: false, failure: "unavailable" }]).translator, source)).toEqual({ ok: false, failure: "unavailable" });
    expect(await translateGuideArticle(stub([{ ok: false, failure: "refused" }]).translator, source)).toEqual({ ok: false, failure: "refused" });
    // A fence around the JSON is tolerated.
    expect((await translateGuideArticle(stub(["```json\n" + reply(EN) + "\n```"]).translator, source)).ok).toBe(true);
  });

  it("stops at the first chunk that fails, and refuses an article of too many chunks without asking", async () => {
    const paragraphs = Array.from({ length: 4 }, (_, index) => `段落${index}。${"あ".repeat(2600)}`);
    const two = { ...source, markdown: paragraphs.join("\n\n") };
    const chunks = splitGuideMarkdown(two.markdown);
    const { translator, asked } = stub([reply(chunks[0]!.replaceAll("あ", "a").replace(/段落(\d)。/, "Paragraph $1. ")), { ok: false, failure: "unavailable" }]);
    expect(await translateGuideArticle(translator, two)).toEqual({ ok: false, failure: "unavailable" });
    expect(asked).toHaveLength(2);
    const huge = { ...source, markdown: Array.from({ length: GUIDE_MAX_CHUNKS + 1 }, () => "あ".repeat(GUIDE_CHUNK_CHARACTERS)).join("\n\n") };
    const none = stub([]);
    expect(await translateGuideArticle(none.translator, huge)).toEqual({ ok: false, failure: "too_long" });
    expect(none.asked).toHaveLength(0);
  });

  it("keeps the photos' ids in the text it returns, so the caller can swap them for the copies", async () => {
    const result = await translateGuideArticle(stub([reply(EN)]).translator, source);
    expect(result.ok && guidePhotoIds(result.translation.markdown)).toEqual([PHOTO]);
  });
});
