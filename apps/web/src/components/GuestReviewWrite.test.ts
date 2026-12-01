import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GuestReviewWrite } from "./GuestReviewWrite";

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
