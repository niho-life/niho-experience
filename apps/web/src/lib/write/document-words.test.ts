import { describe, expect, it } from "vitest";
import { writeDocumentToMarkdown } from "./document";

describe("本文の写真の誤りの言葉（#922）", () => {
  it("内部の言葉（asset・alt）を使わずに、説明文と言う", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const doc = (attrs: Record<string, unknown>) => ({ type: "doc", content: [{ type: "guideFigure", attrs }] });
    for (const attrs of [{ assetId: id, alt: "  " }, { assetId: "not-an-id", alt: "a street" }, { assetId: id, alt: "あ".repeat(301) }]) {
      let message = "";
      try { writeDocumentToMarkdown(doc(attrs)); } catch (error) { message = (error as Error).message; }
      expect(message, JSON.stringify(attrs)).toContain("説明文");
      expect(message).not.toMatch(/asset|alt/i);
    }
  });
});
