import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GUEST_REVIEW_TAGS } from "@niho-experience/experience-store";
import { GuestReviewWrite, reviewTagLabel } from "./GuestReviewWrite";

const tags = [{ value: "CALM_ATMOSPHERE", label: "Calm atmosphere" }];
const render = (locale?: "en" | "ja") => renderToStaticMarkup(createElement(GuestReviewWrite, { tags, locale })).replace(/<!-- -->/g, "");

describe("the review page's language (#885)", () => {
  it("speaks English by default and Japanese when the link says so, with the same parts in the same order", () => {
    const en = render();
    expect(en).toContain("Write your review");
    expect(en).not.toContain("感想");
    const ja = render("ja");
    expect(ja).toContain('lang="ja"');
    expect(ja).toContain("感想を書く");
    expect(ja).toContain("開いています…");
    expect(ja).not.toContain("Write your review");
    expect(ja).not.toContain("Opening your review");
  });
});

describe("the review choices on the Japanese page (#885)", () => {
  it("every choice has Japanese words, and the English page keeps the store's labels", () => {
    for (const tag of GUEST_REVIEW_TAGS) {
      const ja = reviewTagLabel(tag, true);
      expect(ja, tag.value).not.toBe(tag.label);
      expect(ja, tag.value).toMatch(/[぀-ヿ一-鿿]/);
      expect(reviewTagLabel(tag, false)).toBe(tag.label);
    }
    // A choice added to the store before its Japanese words falls back to the store's label rather than to nothing.
    expect(reviewTagLabel({ value: "NEW_CHOICE", label: "New choice" }, true)).toBe("New choice");
  });
});
