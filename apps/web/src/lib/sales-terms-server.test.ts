import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { BOOKING_TERMS_VERSION, INDEPENDENT_SALES_TERMS_VERSION, NIHO_SUPPORT_TERMS_VERSION } from "./sales-terms";

vi.mock("server-only", () => ({}));

import { approvedSalesTerms } from "./sales-terms-server";

describe("published terms from the approved document", () => {
  it.each([
    ["日本語", "予約の前に、体験の内容"],
    ["English", "Before you book"],
    ["NIHOサポートの体験予約", "Panasonic Holdings Corporation"],
    ["独立販売10%のホスト同意", "決済手数料を含む10%"],
    ["NIHOサポート15%のホスト委託条件", "報酬は失効しません"],
  ])("renders the approved %s section", async (heading, text) => {
    expect(JSON.stringify(await approvedSalesTerms(heading))).toContain(text);
  });

  it("uses versions that appear in the approved document", async () => {
    const document = await readFile("../../docs/experience-sales-terms.md", "utf8");
    for (const version of [BOOKING_TERMS_VERSION, INDEPENDENT_SALES_TERMS_VERSION, NIHO_SUPPORT_TERMS_VERSION]) {
      expect(document).toContain(`\`${version}\``);
    }
  });
});
