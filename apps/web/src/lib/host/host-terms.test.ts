import { describe, expect, it } from "vitest";
import { HOST_TERMS_VERSION, hostTermsRevisedLabel } from "./host-terms";

describe("規約の改定日（#890 10）", () => {
  it("版の文字列は、日付の言い方にして画面に出す（版そのものは見せない）", () => {
    expect(hostTermsRevisedLabel("host-registration-2026-11-30-v2")).toBe("2026年11月30日");
    expect(hostTermsRevisedLabel("host-registration-2026-02-03-v1")).toBe("2026年2月3日");
    expect(hostTermsRevisedLabel()).toBe("2026年11月30日");
    expect(hostTermsRevisedLabel()).not.toContain(HOST_TERMS_VERSION);
  });

  it("日付が読めない版は、何も言わない", () => {
    expect(hostTermsRevisedLabel("terms-v3")).toBeNull();
  });
});
