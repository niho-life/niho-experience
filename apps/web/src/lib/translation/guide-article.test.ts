import { describe, expect, it } from "vitest";
import type { Translator } from "./anthropic";
import { GUIDE_CHUNK_CHARACTERS, GUIDE_MAX_CHUNKS, GUIDE_TRANSLATION_CONCURRENCY, GUIDE_TRANSLATION_DEADLINE_MS, fitAlt, fitDescription, fitFigureAlts, fitTitle, guideBlocks, guideShape, guideShapeMismatch, guidePhotoIds, remapGuidePhotos, splitGuideMarkdown, translateGuideArticle } from "./guide-article";
import { guideChunkToOtherLanguage } from "./prompts";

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

type Handler = (request: { title?: string; description?: string; coverAlt?: string; markdown: string }, options: { maxLength?: number; timeoutMs?: number }) => string | { ok: false; failure: "unavailable" | "refused" | "unusable" } | Promise<string | { ok: false; failure: "unavailable" | "refused" | "unusable" }>;
/** A translator whose answer to each request is the handler's (so the order the chunks are asked in does not matter), recording what it was asked. */
function stub(handler: Handler): { translator: Translator; asked: { request: Record<string, string>; timeoutMs?: number }[]; inFlight: { max: number } } {
  const asked: { request: Record<string, string>; timeoutMs?: number }[] = [];
  const inFlight = { current: 0, max: 0 };
  const translator: Translator = async (request, options) => {
    const parsed = JSON.parse(String((request.messages[0] as { content: string }).content)) as Record<string, string>;
    asked.push({ request: parsed, ...(options?.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }) });
    inFlight.current += 1;
    inFlight.max = Math.max(inFlight.max, inFlight.current);
    try {
      const answer = await handler(parsed as never, options ?? {});
      return typeof answer === "string" ? { ok: true, text: answer } : answer;
    } finally { inFlight.current -= 1; }
  };
  return { translator, asked, inFlight };
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const reply = (markdown: string, extra: Record<string, string> = { title: "Kamakura in the rain", description: "How to spend a rainy day.", coverAlt: "Kamakura in the rain" }) => JSON.stringify({ ...extra, markdown });
const source = { language: "ja" as const, title: "雨の日の鎌倉", description: "雨の日の過ごし方。", coverAlt: "雨の鎌倉", markdown: JA };
const latin = (chunk: string) => chunk.replaceAll("あ", "a").replace(/段落(\d)。/, "Paragraph $1. ");
const longSource = (count: number, size = 2000) => ({ ...source, markdown: Array.from({ length: count }, (_, index) => `段落${index}。${"あ".repeat(size)}`).join("\n\n") });

describe("what fits", () => {
  it("cuts a title at the end of a sentence, a clause or a word, and hard only where there is none; a description there is none for is empty", () => {
    expect(fitTitle("Short")).toBe("Short");
    expect(fitTitle(`${"word ".repeat(30)}tail`)).toHaveLength(109);
    expect(fitTitle(`${"word ".repeat(30)}tail`).endsWith("word")).toBe(true);
    expect(fitTitle("x".repeat(200))).toHaveLength(110);
    const sentences = `${"A sentence that goes on for a while. ".repeat(5)}And one more that runs over the limit of the description.`;
    expect(fitDescription(sentences)).toBe("A sentence that goes on for a while. ".repeat(4).trim());
    expect(fitDescription(`${"Part one of a long clause, ".repeat(10)}end`).endsWith("clause")).toBe(true);
    expect(fitDescription(`${"w".repeat(100)} ${"x".repeat(100)}`)).toBe("w".repeat(100));
    expect(fitDescription("x".repeat(300))).toBe("");
    // Japanese has no spaces: at the end of a sentence (。), else a clause (、), else none.
    expect(fitDescription(`${"雨の日の過ごし方を書きました。".repeat(15)}`)).toBe("雨の日の過ごし方を書きました。".repeat(10));
    expect(fitDescription("あ".repeat(200))).toBe("");
    expect(fitDescription(`${"あ".repeat(100)}、${"い".repeat(100)}`)).toBe("あ".repeat(100));
    expect(fitAlt("a".repeat(400))).toHaveLength(300);
    expect(fitAlt("b ".repeat(200)).length).toBeLessThanOrEqual(300);
  });

  it("makes a photo line's description fit and plain, and keeps the rest of the text as it is", () => {
    const long = `![${"A stone path. ".repeat(40)}](niho-guide-asset:${PHOTO})`;
    const fitted = fitFigureAlts(`## H\n\n${long}\n\nA paragraph [with *marks*].`, JA);
    const line = fitted.split("\n").find((candidate) => candidate.startsWith("!["))!;
    expect(line.length).toBeLessThanOrEqual(300 + `![](niho-guide-asset:${PHOTO})`.length);
    expect(line.endsWith(`](niho-guide-asset:${PHOTO})`)).toBe(true);
    expect(fitted).toContain("A paragraph [with *marks*].");
    expect(fitFigureAlts(`![a_b *c* [d] \`e\`](niho-guide-asset:${PHOTO})`, JA)).toBe(`![ab c d e](niho-guide-asset:${PHOTO})`);
    // A description that is nothing after that falls back to the source's own.
    expect(fitFigureAlts(`![*](niho-guide-asset:${PHOTO})`, JA)).toBe(`![石畳の道](niho-guide-asset:${PHOTO})`);
  });
});

describe("translating an article", () => {
  it("returns the title, description, cover text and text of the other language, asking once for a short article", async () => {
    const { translator, asked } = stub(() => reply(EN));
    const result = await translateGuideArticle(translator, source);
    expect(result).toEqual({ ok: true, translation: { title: "Kamakura in the rain", description: "How to spend a rainy day.", coverAlt: "Kamakura in the rain", markdown: EN } });
    expect(asked).toHaveLength(1);
    expect(Object.keys(asked[0]!.request).sort()).toEqual(["coverAlt", "description", "markdown", "title"]);
  });

  it("does not fail because a title, a description or a description of a photo is longer than its limit: it is cut, or the description is left to be written", async () => {
    const english = EN.replace("A stone path", `${"A stone path. ".repeat(40)}`);
    const long = await translateGuideArticle(stub(() => reply(english, { title: `${"A title that goes on. ".repeat(8)}`, description: `${"A long description of the day in the rain. ".repeat(8)}`, coverAlt: "c ".repeat(300) })).translator, source);
    expect(long.ok).toBe(true);
    if (!long.ok) return;
    expect(long.translation.title.length).toBeLessThanOrEqual(110);
    expect(long.translation.title.length).toBeGreaterThan(50);
    expect(long.translation.description.length).toBeLessThanOrEqual(160);
    expect(long.translation.description.length).toBeGreaterThan(30);
    expect(long.translation.coverAlt!.length).toBeLessThanOrEqual(300);
    expect(guideShapeMismatch(JA, long.translation.markdown)).toBeNull();
    // A description with no place to cut is empty, and the translation still stands.
    const blank = await translateGuideArticle(stub(() => reply(EN, { title: "T", description: "d".repeat(400), coverAlt: "C" })).translator, source);
    expect(blank).toMatchObject({ ok: true, translation: { title: "T", description: "" } });
  });

  it("translates a long article in chunks several at a time, in order, with the title in the first request only", async () => {
    const long = longSource(6);
    const chunks = splitGuideMarkdown(long.markdown);
    expect(chunks.length).toBe(6);
    // The later chunks answer first: the order of the text is still the source's.
    const { translator, asked, inFlight } = stub(async (request) => {
      const index = chunks.indexOf(request.markdown);
      await sleep(index === 0 ? 40 : 5);
      return reply(latin(request.markdown), index === 0 ? { title: "T", description: "D", coverAlt: "C" } : {});
    });
    const result = await translateGuideArticle(translator, long);
    expect(result.ok).toBe(true);
    expect(asked).toHaveLength(6);
    expect(asked.filter((call) => "title" in call.request)).toHaveLength(1);
    expect(inFlight.max).toBe(GUIDE_TRANSLATION_CONCURRENCY);
    expect(result.ok && result.translation.markdown.split("\n\n").map((part) => part.slice(0, 12))).toEqual(Array.from({ length: 6 }, (_, index) => `Paragraph ${index}.`));
    expect(GUIDE_TRANSLATION_CONCURRENCY).toBeGreaterThanOrEqual(3);
  });

  it("makes nothing of an answer that is not the article's shape, not JSON, no title, or an unavailable translator", async () => {
    expect(await translateGuideArticle(stub(() => reply(EN.replace("### On the way back", "## On the way back"))).translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub(() => "not json").translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub(() => JSON.stringify({ markdown: EN })).translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub(() => reply(EN, { title: "  ", description: "D", coverAlt: "C" })).translator, source)).toEqual({ ok: false, failure: "unusable" });
    expect(await translateGuideArticle(stub(() => ({ ok: false, failure: "unavailable" })).translator, source)).toEqual({ ok: false, failure: "unavailable" });
    expect(await translateGuideArticle(stub(() => ({ ok: false, failure: "refused" })).translator, source)).toEqual({ ok: false, failure: "refused" });
    expect(await translateGuideArticle((async () => { throw new Error("boom"); }) as unknown as Translator, source)).toEqual({ ok: false, failure: "unavailable" });
    // A fence around the JSON is tolerated.
    expect((await translateGuideArticle(stub(() => "```json\n" + reply(EN) + "\n```").translator, source)).ok).toBe(true);
  });

  it("ends at the first failure without waiting for the other calls, and refuses an article of too many chunks without asking", async () => {
    const long = longSource(4, 2600);
    const chunks = splitGuideMarkdown(long.markdown);
    const { translator, asked } = stub(async (request) => {
      if (request.markdown === chunks[1]) return { ok: false, failure: "unavailable" } as const;
      await sleep(400);
      return reply(latin(request.markdown));
    });
    const started = Date.now();
    expect(await translateGuideArticle(translator, long)).toEqual({ ok: false, failure: "unavailable" });
    expect(Date.now() - started).toBeLessThan(300);
    expect(asked.length).toBeLessThanOrEqual(4);
    const huge = { ...source, markdown: Array.from({ length: GUIDE_MAX_CHUNKS + 1 }, () => "あ".repeat(GUIDE_CHUNK_CHARACTERS)).join("\n\n") };
    const none = stub(() => reply(""));
    expect(await translateGuideArticle(none.translator, huge)).toEqual({ ok: false, failure: "too_long" });
    expect(none.asked).toHaveLength(0);
  });

  it("makes nothing when the deadline comes, ends each call within what is left of it, and never asks a call past its own limit", async () => {
    const long = longSource(6);
    const never = stub(async () => { await sleep(1_000); return reply("x"); });
    const started = Date.now();
    expect(await translateGuideArticle(never.translator, long, { deadlineMs: 80, callLimitMs: 50 })).toEqual({ ok: false, failure: "unavailable" });
    expect(Date.now() - started).toBeLessThan(400);
    // Each call is told to end within the call limit and what is left of the deadline, whichever is less.
    for (const call of never.asked) expect(call.timeoutMs).toBeLessThanOrEqual(50);
    const slow = stub(async (request) => { await sleep(30); return reply(latin(request.markdown), request.title === undefined ? {} : { title: "T", description: "D", coverAlt: "C" }); });
    const second = await translateGuideArticle(slow.translator, longSource(5), { deadlineMs: 70, callLimitMs: 1_000, concurrency: 1 });
    expect(second).toEqual({ ok: false, failure: "unavailable" });
    expect(slow.asked.length).toBeLessThan(5);
    for (const call of slow.asked) expect(call.timeoutMs).toBeLessThanOrEqual(70);
    expect(GUIDE_TRANSLATION_DEADLINE_MS).toBeLessThanOrEqual(90_000);
  });

  it("keeps the photos' ids in the text it returns, so the caller can swap them for the copies", async () => {
    const result = await translateGuideArticle(stub(() => reply(EN)).translator, source);
    expect(result.ok && guidePhotoIds(result.translation.markdown)).toEqual([PHOTO]);
  });
});

describe("the request for a chunk", () => {
  it("leaves room in the answer for a chunk (Japanese runs about twice as many tokens as its characters, with the JSON and thinking), and asks for the short texts to fit", () => {
    const request = guideChunkToOtherLanguage({ title: "T", markdown: "x" }, "en");
    expect(request.max_tokens).toBeGreaterThanOrEqual(GUIDE_CHUNK_CHARACTERS * 3);
    const system = String(request.system);
    expect(system).toContain("Translate the markdown faithfully and completely");
    expect(system).toContain("keep their meaning, and write them so that they fit the limit");
    expect(system).not.toContain("The title must be at most 110 characters and the description at most 160 characters in the translation.");
    expect(system).toContain("polite Japanese");
  });
});
