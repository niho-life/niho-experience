import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AnalyticsPrivacyControl } from "./AnalyticsPrivacyControl";

describe("AnalyticsPrivacyControl", () => {
  it("renders valid inline content inside the privacy notice paragraph", () => {
    const markup = renderToStaticMarkup(createElement("p", null, createElement(AnalyticsPrivacyControl)));

    expect(markup).toContain("<p><span");
    expect(markup.match(/<p(?:\s|>)/g)).toHaveLength(1);
  });
});
