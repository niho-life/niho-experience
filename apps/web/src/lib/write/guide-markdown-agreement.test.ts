import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { GuideRepository, StoreValidationError } from "@niho-experience/experience-store";
import { GuideMarkdownError, parseGuideMarkdown, parseGuideMarkdownForReading } from "@/lib/guide-markdown";
import { markdownToWriteDocument, UnsupportedWriteContentError } from "./document";

/** ストアが本文として受け付けるか：検証を通ると、次に DB（このテストでは必ず失敗する偽の接続）へ進む。 */
async function storeAccepts(markdown: string): Promise<boolean> {
  const reached = new Error("reached the database");
  const pool = { async connect() { throw reached; } } as unknown as Pool;
  try {
    await new GuideRepository(pool).createArticle("hst_synthetic_owner", {
      id: "agreement-guide", slug: "agreement-guide", subject: { kind: "PROVIDER" as const, providerId: "provider-a" }, title: "A guide", content: { language: "en" as const, markdown },
    });
  } catch (error) {
    if (error instanceof StoreValidationError) return false;
    return true;
  }
  return true;
}
const webAccepts = (markdown: string) => { try { parseGuideMarkdown(markdown); return true; } catch { return false; } };

/** 本文で、ストアが受け付けるのに、web の厳密な解析が断る例（CLI や API で書いた本文で起こりうる、#922 の 8）。読ませる文も添える。 */
const CANDIDATES: Record<string, { markdown: string; readable: string }> = {
  "list then a paragraph, no blank line": { markdown: "## Walk\n\n- one\n- two\nBack on the street.", readable: "Back on the street." },
  "numbered list that starts at 3": { markdown: "## Walk\n\n3. third\n4. fourth", readable: "third" },
  "bullet list then numbered list, no blank line": { markdown: "## Walk\n\n- one\n1. first", readable: "first" },
  "an item indented under a list": { markdown: "## Walk\n\n- one\n  - nested", readable: "nested" },
  "a four-space indented line": { markdown: "## Walk\n\n    four spaces", readable: "four spaces" },
  "a table then a paragraph, no blank line": { markdown: "## Walk\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\nAfter the table.", readable: "After the table." },
  "a heading with a closing #": { markdown: "## Walk ##\n\nText.", readable: "Text." },
};
const textOf = (blocks: ReturnType<typeof parseGuideMarkdownForReading>["blocks"]) => JSON.stringify(blocks);

describe("ストアが受け付けるが web の厳密な解析が断る本文を、例外にせず読める形で出す（#922 の 8）", () => {
  it.each(Object.entries(CANDIDATES))("%s", async (_name, { markdown, readable }) => {
    // 再現：ストアは受け付け、厳密な解析は GuideMarkdownError で断る。
    expect(await storeAccepts(markdown)).toBe(true);
    expect(webAccepts(markdown)).toBe(false);
    expect(() => parseGuideMarkdown(markdown)).toThrow(GuideMarkdownError);
    // 編集画面の読み込みは、生の解析の例外ではなく「開けない本文」として、読めない行と抜粋つきで断る（#923）。画面は例外にしない。
    let thrown: unknown;
    try { markdownToWriteDocument(markdown); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(UnsupportedWriteContentError);
    expect(thrown).not.toBeInstanceOf(GuideMarkdownError);
    expect((thrown as UnsupportedWriteContentError).line).toBeGreaterThan(0);

    // 直し：読む側は例外にならず、本文が読める。
    const reading = parseGuideMarkdownForReading(markdown);
    expect(reading.plain).toBe(true);
    expect(reading.blocks.length).toBeGreaterThan(0);
    expect(textOf(reading.blocks)).toContain(readable);
  });

  it("厳密な解析に通る本文は、今のまま（plain ではない）", () => {
    const reading = parseGuideMarkdownForReading("## Walk\n\nA **bold** line.\n\n- one\n- two");
    expect(reading.plain).toBe(false);
    expect(reading.blocks.map((block) => block.type)).toEqual(["heading", "paragraph", "list"]);
  });

  it("読むための解析は、見出し・リスト・段落の形を残し、写真の行は出さず、番号のリストは番号のまま", () => {
    const { blocks } = parseGuideMarkdownForReading("## Walk ##\n\n![a street](/x.jpg)\n\n3. third\n4. fourth\nAfter the list.");
    expect(blocks.map((block) => block.type)).toEqual(["heading", "list", "paragraph"]);
    expect(blocks[1]).toMatchObject({ type: "list", ordered: true });
    expect(textOf(blocks)).not.toContain("a street");
    expect(blocks[0]).toMatchObject({ type: "heading", level: 2, children: [{ type: "text", value: "Walk" }] });
  });
});
