import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { StoreAccessDeniedError, StoreConflictError, StoreGuideProductLinkUnavailableError, StoreValidationError } from "@niho-experience/experience-store";
import { publishRefusalReason } from "./publish-refusal";
import { WRITE_PUBLISH_REASONS, isWritePublishReason } from "./publish-reason";

const storeSource = readFileSync(fileURLToPath(new URL("../../../../../packages/experience-store/src/guides.ts", import.meta.url)), "utf8");

/** 公開のときにストアが出す拒否の文（`commitPublication`）と、画面が言う理由。文は store の guides.ts に実在することも確かめる。 */
const REFUSALS: readonly { readonly make: () => Error; readonly reason: string | null; readonly inStore: string }[] = [
  { make: () => new StoreValidationError("Guide publication declared Japanese (ja) must have a Japanese title and body."), reason: "script", inStore: "must have a Japanese title and body" },
  { make: () => new StoreValidationError("Guide publication title and body must use Latin script."), reason: "script", inStore: "title and body must use Latin script" },
  { make: () => new StoreValidationError("guide.title must contain 1-110 characters."), reason: "title", inStore: 'assertNonEmptyText(article.title, "guide.title"' },
  { make: () => new StoreValidationError("Guide publication Markdown needs at least one ## heading."), reason: "heading", inStore: "needs at least one ## heading" },
  { make: () => new StoreValidationError("guide.content.markdown line 4 nests a note."), reason: "note", inStore: "nests a note." },
  { make: () => new StoreValidationError("guide.content.markdown line 9 closes no note."), reason: "note", inStore: "closes no note." },
  { make: () => new StoreValidationError("Guide publication still contains a CONFIRM marker."), reason: "confirm", inStore: "still contains a CONFIRM marker" },
  { make: () => new StoreValidationError("A guide without a lead needs an opening body paragraph."), reason: "lead", inStore: "without a lead needs an opening body paragraph" },
  { make: () => new StoreValidationError("Every guide figure must have confirmed Web publication rights and a public credit."), reason: "figures", inStore: "Every guide figure must have confirmed Web publication rights" },
  { make: () => new StoreValidationError("guide.cover.alt must contain 1-300 characters."), reason: "cover", inStore: '"guide.cover.alt"' },
  { make: () => new StoreValidationError("Guide cover Web publication permission must be confirmed."), reason: "cover", inStore: "cover Web publication permission must be confirmed" },
  { make: () => new StoreValidationError("A guide may link at most three products."), reason: "links", inStore: "may link at most three products" },
  { make: () => new StoreValidationError("Guide product links must be unique."), reason: "links", inStore: "product links must be unique" },
  { make: () => new StoreConflictError("A selected guide photo is no longer available."), reason: "photo", inStore: "selected guide photo is no longer available" },
  { make: () => new StoreConflictError("The selected guide category is no longer active."), reason: "category", inStore: "selected guide category is no longer active" },
  { make: () => new StoreGuideProductLinkUnavailableError(), reason: "links", inStore: "StoreGuideProductLinkUnavailableError()" },
];

describe("公開できなかった理由を、画面の言葉にできる形にする（#922）", () => {
  it.each(REFUSALS.map((refusal) => [refusal.make().message, refusal] as const))("%s", (_message, refusal) => {
    expect(publishRefusalReason(refusal.make())).toBe(refusal.reason);
    expect(isWritePublishReason(refusal.reason)).toBe(true);
  });

  it("読んでいるストアの文が、今の guides.ts に実在する（文が変わったら、ここで気づく）", () => {
    for (const refusal of REFUSALS) expect(storeSource, refusal.inStore).toContain(refusal.inStore);
  });

  it("本当の競合・見つからない・知らない理由は、理由を付けない（今のままの文）", () => {
    expect(publishRefusalReason(new StoreConflictError("Guide draft revision mismatch."))).toBeNull();
    expect(publishRefusalReason(new StoreAccessDeniedError())).toBeNull();
    expect(publishRefusalReason(new StoreValidationError("something else"))).toBeNull();
    expect(publishRefusalReason(new Error("boom"))).toBeNull();
    expect(publishRefusalReason("not an error")).toBeNull();
  });

  it("どの理由にも、画面の文と直す欄がある。記事の言語で文を言い分ける理由もある", () => {
    for (const [reason, entry] of Object.entries(WRITE_PUBLISH_REASONS)) {
      expect(entry.message("ja"), reason).not.toBe("");
      expect(entry.field, reason).toBeTruthy();
    }
    expect(WRITE_PUBLISH_REASONS.script.message("ja")).toContain("日本語");
    expect(WRITE_PUBLISH_REASONS.script.message("en")).toContain("英語");
    expect(isWritePublishReason("nope")).toBe(false);
  });
});
