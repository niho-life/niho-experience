import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AccountPhoto, photoToShow } from "./AccountPhoto";

const NIHO = "https://images.example.test/niho.webp?X-Goog-Signature=abc";
const OWN = "/host/api/member-profiles/provider-a/photo?assetId=asset-1";

describe("the account's photo, in order (#859)", () => {
  it("tries NIHO's photo, then the person's own, then gives up for the initial", () => {
    expect(photoToShow([NIHO, OWN], [])).toBe(NIHO);
    // NIHO's expired (at first or after the page is open): the person's own one.
    expect(photoToShow([NIHO, OWN], [NIHO])).toBe(OWN);
    // Neither can be read: no photo, the initial or the person's glyph shows.
    expect(photoToShow([NIHO, OWN], [NIHO, OWN])).toBeNull();
    expect(photoToShow([NIHO], [NIHO])).toBeNull();
    expect(photoToShow([], [])).toBeNull();
  });

  it("draws the first source with no referrer, and nothing but the fallback when there is none", () => {
    const html = renderToStaticMarkup(createElement(AccountPhoto, { sources: [NIHO, OWN], className: "size-7", fallback: createElement("b", null, "ア") }));
    expect(html).toContain(`src="${NIHO}"`);
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).not.toContain(OWN);
    expect(html).not.toContain("<b>");
    expect(renderToStaticMarkup(createElement(AccountPhoto, { sources: [], className: "size-7", fallback: createElement("b", null, "合") }))).toBe("<b>合</b>");
  });
});
