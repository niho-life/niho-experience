import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { PublicSellerDisclosure } from "@niho-experience/experience-store";

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("@/lib/config", () => ({ config: { japaneseSiteEnabled: true } }));
vi.mock("@/lib/experience/site-publications", () => ({ getSitePublicExperience: lookup }));

import { HostSellerDisclosurePreview } from "@/components/host/HostSellerDisclosurePreview";
import { SiteSellerInformationPage } from "./SiteSellerInformationPage";

const seller: PublicSellerDisclosure = {
  method: "NATIVE", sellerKind: "BUSINESS", sellerDisplayName: "合成販売者合同会社", representativeName: "合成 花子",
  publicAddress: "鎌倉市 合成町 0-0-0\nみどりビル 2F", publicPhone: "0467-00-0000", publicEmail: "hello@example.test",
};

function textOfContactRows(html: string) {
  const firstTable = html.match(/<dl\b[^>]*>([\s\S]*?)<\/dl>/)?.[1] ?? "";
  return [...firstTable.matchAll(/<d[td]\b[^>]*>([\s\S]*?)<\/d[td]>/g)].map((row) => row[1]!.replace(/<[^>]+>/g, ""));
}

it("renders the preview's contact details in both public locales with the existing labels and mail link", async () => {
  const slug = "synthetic-seller";
  lookup.mockResolvedValue({ kind: "published", item: {
    publication: { slug, publicTitle: "Synthetic experience", japanese: { title: "合成体験" }, unitAmount: 3000 },
    saleTerms: null, sellerDisclosure: seller,
  } });
  const preview = renderToStaticMarkup(createElement(HostSellerDisclosurePreview, { seller }));
  const japanese = renderToStaticMarkup(await SiteSellerInformationPage({ slug, locale: "ja" }));
  const english = renderToStaticMarkup(await SiteSellerInformationPage({ slug, locale: "en" }));
  const values = [seller.sellerDisplayName, seller.representativeName, seller.publicAddress, seller.publicPhone, seller.publicEmail];
  const japaneseRows = ["販売事業者", "運営責任者", "所在地", "電話番号", "メールアドレス"].flatMap((label, index) => [label, values[index]]);
  const englishRows = ["Seller", "Responsible person", "Address", "Phone", "Email"].flatMap((label, index) => [label, values[index]]);

  expect(textOfContactRows(preview)).toEqual(japaneseRows);
  expect(textOfContactRows(japanese)).toEqual(japaneseRows);
  expect(textOfContactRows(english)).toEqual(englishRows);
  expect(japanese).toContain(`href="/experiences/${slug}/seller"`);
  expect(english).toContain(`href="/ja/experiences/${slug}/seller"`);
  expect(japanese).toContain(`href="mailto:${seller.publicEmail}"`);
  expect(english).toContain(`href="mailto:${seller.publicEmail}"`);
});
