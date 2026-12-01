import { describe, expect, it } from "vitest";
import { writeDocumentToMarkdown } from "./document";

describe("本文の写真の誤りの言葉（#922）", () => {
  it("内部の言葉（asset・alt）を使わずに、説明文と言う", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const doc = (attrs: Record<string, unknown>) => ({ type: "doc", content: [{ type: "guideFigure", attrs }] });
    // 説明は任意（空なら記事の題を使う、#923）。題を渡さないときの空の説明、300字を超える説明は、説明文と言う。写真の情報が正しくないときは、写真と言う。
    for (const [attrs, word] of [[{ assetId: id, alt: "  " }, "説明文"], [{ assetId: "not-an-id", alt: "a street" }, "写真"], [{ assetId: id, alt: "あ".repeat(301) }, "説明文"]] as const) {
      let message = "";
      try { writeDocumentToMarkdown(doc(attrs)); } catch (error) { message = (error as Error).message; }
      expect(message, JSON.stringify(attrs)).toContain(word);
      expect(message).not.toMatch(/asset|alt/i);
    }
  });
});
