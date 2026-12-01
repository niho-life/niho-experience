import type { JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { BODY_ONE_TABLE, BODY_ONE_TABLE_ONE_NOTE, BODY_ONE_TABLE_TWO_NOTES, SYNTHETIC_BODIES, SYNTHETIC_PHOTO_ID } from "./fixtures/write-bodies";
import { parseGuideMarkdown, type GuideInline } from "@/lib/guide-markdown";
import { hasEmptyPhotoAlt, legacyPhotoCount, markdownToWriteDocument, photoAltFor, UnsupportedWriteContentError, unsupportedBodyReason, writeDocumentToMarkdown } from "./document";

const text = (value: string, ...marks: string[]): JSONContent => ({ type: "text", text: value, ...(marks.length ? { marks: marks.map((type) => type === "link" ? { type, attrs: { href: "/guides/x" } } : { type }) } : {}) });
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const cell = (type: "tableHeader" | "tableCell", value: string, align: string | null = null): JSONContent => ({ type, attrs: { align }, content: [paragraph(...(value ? [text(value)] : []))] });
const row = (...cells: JSONContent[]): JSONContent => ({ type: "tableRow", content: cells });
const table = (...rows: JSONContent[]): JSONContent => ({ type: "table", content: rows });

describe("write Markdown document", () => {
  it("round trips the safe TipTap subset", () => {
    const source = "## A morning walk\n\nA **bold** paragraph with *emphasis* and [a link](/guides/example).\n\n- one\n- two";
    const saved = writeDocumentToMarkdown(markdownToWriteDocument(source));
    expect(parseGuideMarkdown(saved)).toEqual(parseGuideMarkdown(source));
  });

  it("keeps canonical private photo URIs", () => {
    const id = "00000000-0000-4000-8000-000000000216";
    const source = `## Photo\n\n![A synthetic photo](niho-guide-asset:${id})`;
    expect(writeDocumentToMarkdown(markdownToWriteDocument(source))).toBe(source);
  });
});

describe("synthetic bodies keep their meaning through the editor (#923)", () => {
  for (const [name, source] of Object.entries(SYNTHETIC_BODIES)) {
    it(`opens and writes back ${name} to what the public page reads, and settles on one form`, () => {
      const opened = markdownToWriteDocument(source);
      const saved = writeDocumentToMarkdown(opened);
      // The public page reads the written text the same way (markdownToWriteDocument already checked the meaning; this pins the two trees).
      expect(JSON.stringify(parseGuideMarkdown(saved).map(({ type }) => type))).toBe(JSON.stringify(parseGuideMarkdown(source).map(({ type }) => type)));
      // Opening what the editor wrote gives the same text again: nothing moves a second time.
      expect(writeDocumentToMarkdown(markdownToWriteDocument(saved))).toBe(saved);
      expect(markdownToWriteDocument(saved)).toEqual(opened);
    });
  }

  it("has the three shapes of the published articles: a table, a table and two boxes, a table and one box", () => {
    const kinds = (source: string) => parseGuideMarkdown(source).filter((block) => block.type === "table" || block.type === "note").map((block) => block.type);
    expect(kinds(BODY_ONE_TABLE)).toEqual(["table"]);
    expect(kinds(BODY_ONE_TABLE_TWO_NOTES)).toEqual(["note", "table", "note"]);
    expect(kinds(BODY_ONE_TABLE_ONE_NOTE)).toEqual(["note", "table"]);
  });

  it("keeps the column alignment, the escaped pipe and the empty corner of a table", () => {
    const saved = writeDocumentToMarkdown(markdownToWriteDocument(BODY_ONE_TABLE));
    expect(saved).toContain("| :--- | :---: | ---: |");
    expect(saved).toContain("| 海沿いの道 | 10\\:00 | 風の日は \\| に注意 |");
    const corner = writeDocumentToMarkdown(markdownToWriteDocument(BODY_ONE_TABLE_ONE_NOTE));
    expect(corner).toContain("|  | 朝 | 昼 |");
    expect(corner).toContain("| --- | --- | --- |");
  });

  it("joins a paragraph folded over lines the way the public page does, and writes it on one line", () => {
    const opened = markdownToWriteDocument("## A\n\nfirst line\nsecond line");
    expect(opened.content?.[1]).toEqual({ type: "paragraph", content: [{ type: "text", text: "first line second line" }] });
    expect(writeDocumentToMarkdown(opened)).toBe("## A\n\nfirst line second line");
  });

  it("keeps a body that is already in the editor's own form byte for byte", () => {
    const canonical = writeDocumentToMarkdown(markdownToWriteDocument(BODY_ONE_TABLE_TWO_NOTES));
    expect(writeDocumentToMarkdown(markdownToWriteDocument(canonical))).toBe(canonical);
    expect(canonical).toContain(`![A synthetic photo of a quiet street](niho-guide-asset:${SYNTHETIC_PHOTO_ID})`);
    expect(canonical).toContain(":::note\nこの道は、雨の日は滑りやすいです。\n\n- 傘をたたむ\n- 手すりを使う\n:::");
  });
});

describe("bold, italic, links and confirm marks", () => {
  const roundTrip = (source: string) => writeDocumentToMarkdown(markdownToWriteDocument(source));

  it("keeps bold and italic on the same text, in either nesting", () => {
    for (const source of ["***both***", "**bold *both***", "*italic **both***", "***both** italic*", "***both* bold**", "**a *b* c**", "*a **b** c*"]) {
      expect(roundTrip(source), source).toBe(source);
    }
    const both = markdownToWriteDocument("**bold *both***");
    expect(both.content?.[0]?.content).toEqual([
      { type: "text", text: "bold ", marks: [{ type: "bold" }] },
      { type: "text", text: "both", marks: [{ type: "bold" }, { type: "italic" }] },
    ]);
    expect(roundTrip("**bold *both***")).toBe("**bold *both***");
    expect(roundTrip("***both***")).toBe("***both***");
  });

  it("keeps one link around text with bold in it, instead of cutting it in two", () => {
    expect(roundTrip("[**Kamakura** guide](/guides/x) next")).toBe("[**Kamakura** guide](/guides/x) next");
    expect(roundTrip("a [b](/guides/x)[c](/guides/x)")).toBe("a [bc](/guides/x)");
  });

  it("keeps a confirm mark where it stands, in a paragraph and in a table cell, and says what a bad one is", () => {
    const source = "check [CONFIRM: opening hours] first\n\n| A | B |\n| --- | --- |\n| row | [CONFIRM: price] |";
    expect(roundTrip(source)).toBe(source);
    const opened = markdownToWriteDocument("a [CONFIRM: x] b");
    expect(opened.content?.[0]?.content?.[1]).toEqual({ type: "guideConfirm", attrs: { value: "x" } });
    expect(() => writeDocumentToMarkdown(doc(paragraph({ type: "guideConfirm", attrs: { value: "  " } })))).toThrow("確認の印");
    expect(() => writeDocumentToMarkdown(doc(paragraph({ type: "guideConfirm", attrs: { value: "a [b]" } })))).toThrow("「[」「]」");
    expect(() => writeDocumentToMarkdown(doc(paragraph({ type: "guideConfirm", attrs: { value: "a" }, marks: [{ type: "link", attrs: { href: "/guides/x" } }] })))).toThrow("リンク");
  });

  it("keeps spaces and escaped symbols as they are", () => {
    const source = "  two  spaces \\* not emphasis \\[no link\\] 1\\. not a list";
    expect(parseGuideMarkdown(roundTrip(source))).toEqual(parseGuideMarkdown(source));
    expect(roundTrip("a \\| b")).toBe("a \\| b");
  });

  it("puts a bold word's surrounding spaces outside the marks", () => {
    const written = writeDocumentToMarkdown(doc(paragraph(text("go "), text(" far ", "bold"), text("now"))));
    expect(written).toBe("go  **far** now");
  });

  it("never writes text the public page would read differently: a crossing overlap is refused with a reason", () => {
    const crossing = doc(paragraph(text("a", "italic"), text("b", "bold", "italic"), text("c", "bold")));
    expect(() => writeDocumentToMarkdown(crossing)).toThrow(UnsupportedWriteContentError);
    expect(() => writeDocumentToMarkdown(crossing)).toThrow("重なり");
  });

  it("reads back every mix of bold and italic on short runs as the same words and marks, or refuses it", () => {
    type Token = { readonly word: string; readonly marks: string };
    const merge = (tokens: readonly Token[]): Token[] => tokens.reduce<Token[]>((out, token) => {
      const last = out.at(-1);
      if (last && last.word.trim() && token.word.trim() && last.marks === token.marks) out[out.length - 1] = { word: last.word + token.word, marks: last.marks };
      else out.push(token);
      return out;
    }, []);
    const read = (nodes: readonly GuideInline[], bold = false, italic = false): Token[] => nodes.flatMap((node): Token[] => {
      if (node.type === "text") return node.value.split(/(\s+)/).filter(Boolean).map((word) => ({ word, marks: word.trim() ? `${bold ? "b" : ""}${italic ? "i" : ""}` : "" }));
      if (node.type === "confirm") return [{ word: `[${node.value}]`, marks: "" }];
      if (node.type === "link") return read(node.children, bold, italic);
      return read(node.children, bold || node.type === "strong", italic || node.type === "em");
    });
    const words = ["a", "b", "c", "d"];
    let accepted = 0;
    let refused = 0;
    for (let seed = 0; seed < 4 ** 4 * 2; seed++) {
      const spaced = seed >= 4 ** 4;
      const runs = words.map((word, index) => {
        const code = Math.floor(seed / 4 ** index) % 4;
        return { word, marks: [...(code & 1 ? ["bold"] : []), ...(code & 2 ? ["italic"] : [])] };
      });
      const nodes = runs.flatMap(({ word, marks }, index) => [text(word, ...marks), ...(spaced && index < runs.length - 1 ? [text(" ")] : [])]);
      let saved: string;
      try { saved = writeDocumentToMarkdown(doc(paragraph(...nodes))); }
      catch (error) { expect(error).toBeInstanceOf(UnsupportedWriteContentError); refused++; continue; }
      accepted++;
      const expected = merge(runs.flatMap(({ word, marks }, index): Token[] => [
        { word, marks: `${marks.includes("bold") ? "b" : ""}${marks.includes("italic") ? "i" : ""}` },
        ...(spaced && index < runs.length - 1 ? [{ word: " ", marks: "" }] : []),
      ]));
      const block = parseGuideMarkdown(saved)[0];
      expect(block?.type === "paragraph" ? merge(read(block.children)) : null, saved).toEqual(expected);
    }
    // Runs that touch each other and cross (one mark ends inside the other) are the only ones refused.
    expect(accepted).toBeGreaterThan(300);
    expect(refused).toBeLessThan(accepted);
  });
});

describe("tables the editor writes", () => {
  const good = table(
    row(cell("tableHeader", ""), cell("tableHeader", "朝", "center"), cell("tableHeader", "昼")),
    row(cell("tableCell", "市場"), cell("tableCell", "静か"), cell("tableCell", "")),
  );

  it("writes a header row, a separator row with the alignment, and full body rows", () => {
    expect(writeDocumentToMarkdown(doc(good))).toBe("|  | 朝 | 昼 |\n| --- | :---: | --- |\n| 市場 | 静か |  |");
  });

  it("refuses what the store would refuse, before it is saved, and says why", () => {
    const refused = (message: string, ...rows: JSONContent[]) => expect(() => writeDocumentToMarkdown(doc(table(...rows)))).toThrow(message);
    refused("少なくとも1行", row(cell("tableHeader", "A"), cell("tableHeader", "B")));
    refused("列の数をそろえて", row(cell("tableHeader", "A"), cell("tableHeader", "B")), row(cell("tableCell", "x")));
    refused("見出しの行に、空の列", row(cell("tableHeader", "A"), cell("tableHeader", "")), row(cell("tableCell", "x"), cell("tableCell", "y")));
    refused("行の見出し", row(cell("tableHeader", "A"), cell("tableHeader", "B")), row(cell("tableCell", ""), cell("tableCell", "y")));
    expect(() => writeDocumentToMarkdown(doc({ type: "table", content: [row({ ...cell("tableHeader", "A"), attrs: { colspan: 2 } }), row(cell("tableCell", "x"))] }))).toThrow("結合");
  });

  it("escapes a pipe typed into a cell, and writes marks inside it", () => {
    const written = writeDocumentToMarkdown(doc(table(
      row(cell("tableHeader", ""), cell("tableHeader", "B")),
      row({ type: "tableCell", attrs: { align: null }, content: [paragraph(text("a|b", "bold"))] }, cell("tableCell", "y")),
    )));
    expect(written).toContain("| **a\\|b** | y |");
    expect(parseGuideMarkdown(written)[0]).toMatchObject({ type: "table", rows: [[[{ type: "strong" }], [{ type: "text", value: "y" }]]] });
  });
});

describe("boxes (:::note) the editor writes", () => {
  it("holds paragraphs and lists, and an empty box is the same as no box", () => {
    const note = (...content: JSONContent[]): JSONContent => ({ type: "guideNote", content });
    const list: JSONContent = { type: "bulletList", content: [{ type: "listItem", content: [paragraph(text("a"))] }] };
    expect(writeDocumentToMarkdown(doc(note(paragraph(text("hello")), list)))).toBe(":::note\nhello\n\n- a\n:::");
    expect(writeDocumentToMarkdown(doc(paragraph(text("x")), note(paragraph())))).toBe("x");
    expect(() => writeDocumentToMarkdown(doc(note({ type: "heading", attrs: { level: 2 }, content: [text("no")] })))).toThrow("囲みの中");
    expect(() => writeDocumentToMarkdown(doc(note({ type: "guideFigure", attrs: { assetId: SYNTHETIC_PHOTO_ID, alt: "x" } })))).toThrow("囲みの中");
  });
});

describe("a body the editor cannot open", () => {
  it("says which line and what, leaving the text itself alone", () => {
    const source = "## Fine\n\n<div>raw html</div>\n\nmore";
    const before = source;
    try { markdownToWriteDocument(source); expect.unreachable(); }
    catch (error) {
      expect(error).toBeInstanceOf(UnsupportedWriteContentError);
      const unsupported = error as UnsupportedWriteContentError;
      expect(unsupported.line).toBe(3);
      expect(unsupported.excerpt).toBe("<div>raw html</div>");
      expect(unsupportedBodyReason(unsupported)).toBe("3 行目「<div>raw html</div>」の書き方を、この画面では扱えません。");
    }
    expect(source).toBe(before);
  });
});

describe("photos in the body", () => {
  it("opens and keeps an old-format (URL) photo as it was written, and counts it", () => {
    const legacy = '## Old\n\n![An old photo](/guides/old.jpg "Taken in spring")';
    const opened = markdownToWriteDocument(legacy);
    expect(opened.content?.[1]).toEqual({ type: "guideFigure", attrs: { assetId: null, alt: "An old photo", originalMarkdown: '![An old photo](/guides/old.jpg "Taken in spring")' } });
    expect(writeDocumentToMarkdown(opened)).toBe(legacy);
    expect(legacyPhotoCount(opened)).toBe(1);
    expect(legacyPhotoCount(markdownToWriteDocument(BODY_ONE_TABLE_TWO_NOTES))).toBe(0);
  });

  it("has no caption on a private photo: the public reading refuses one, so the alt text is the only description", () => {
    expect(() => markdownToWriteDocument(`![x](niho-guide-asset:${SYNTHETIC_PHOTO_ID} "caption")`)).toThrow(UnsupportedWriteContentError);
  });
});

describe("a body photo's description is optional (#923, decision of 2026-12-02)", () => {
  const photo = (alt: string): JSONContent => ({ type: "guideFigure", attrs: { assetId: SYNTHETIC_PHOTO_ID, alt, originalMarkdown: null } });
  const line = (alt: string) => `![${alt}](niho-guide-asset:${SYNTHETIC_PHOTO_ID})`;

  it("writes an empty description as the article's title (the saved form cannot hold an empty one), or 写真 / Photo with no title", () => {
    expect(writeDocumentToMarkdown(doc(photo("")), { photoAlt: "鎌倉の朝を歩く" })).toBe(line("鎌倉の朝を歩く"));
    expect(writeDocumentToMarkdown(doc(photo("  ")), { photoAlt: photoAltFor("", "ja") })).toBe(line("写真"));
    expect(writeDocumentToMarkdown(doc(photo("")), { photoAlt: photoAltFor("   ", "en") })).toBe(line("Photo"));
    expect(writeDocumentToMarkdown(doc(photo("書いた説明")), { photoAlt: "鎌倉の朝を歩く" })).toBe(line("書いた説明"));
    expect(() => writeDocumentToMarkdown(doc(photo("")))).toThrow("説明");
    // 題は、記号を含んでも、保存できる形で説明になる。
    expect(parseGuideMarkdown(writeDocumentToMarkdown(doc(photo("")), { photoAlt: photoAltFor("A *tea* [walk] | 2026!", "en") }))[0]).toMatchObject({ type: "figure", alt: "A *tea* [walk] | 2026!" });
  });

  it("shows a photo whose description is the title as an empty one, writes it back as the same text, and keeps a description someone wrote", () => {
    const photoAlt = "鎌倉の朝を歩く";
    for (const [source, shown] of [[line(photoAlt), ""], [line("書いた説明"), "書いた説明"], [line("写真"), "写真"]] as const) {
      const opened = markdownToWriteDocument(`## A\n\n${source}`, { photoAlt });
      expect(opened.content?.[1]?.attrs?.alt).toBe(shown);
      expect(writeDocumentToMarkdown(opened, { photoAlt })).toBe(`## A\n\n${source}`);
    }
    // 題が無いときの「写真」は、空として見せる（題が付くと、その題になる）。
    const placeholder = markdownToWriteDocument(line("写真"), { photoAlt: photoAltFor("", "ja") });
    expect(placeholder.content?.[0]?.attrs?.alt).toBe("");
    expect(writeDocumentToMarkdown(placeholder, { photoAlt: "朝の鎌倉" })).toBe(line("朝の鎌倉"));
  });

  it("knows which bodies have a photo with no description of its own", () => {
    expect(hasEmptyPhotoAlt(doc(photo("")))).toBe(true);
    expect(hasEmptyPhotoAlt(doc(photo("説明")))).toBe(false);
    expect(hasEmptyPhotoAlt(doc({ type: "guideFigure", attrs: { assetId: null, alt: "", originalMarkdown: "![x](/y.jpg)" } }))).toBe(false);
    expect(photoAltFor("  A\n tea walk  ", "en")).toBe("A tea walk");
  });
});
