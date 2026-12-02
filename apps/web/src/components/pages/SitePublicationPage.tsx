import type { Metadata } from "next";
import type { SiteDetailSelection } from "@/lib/experience/site-booking-selection";
import { publicMetadata } from "@/lib/public-metadata";
import { seoDescription } from "@/lib/seo-description";
import type { SitePublicExperience } from "@/lib/experience/site-publications";
import { config } from "@/lib/config";
import { loadSitePublicationReads, sitePublicationSettings } from "@/lib/experience/site-publication-reads";
import { SitePublicationView } from "./SitePublicationView";

export function sitePublicationMetadata(item: SitePublicExperience, locale: "en" | "ja" = "en"): Metadata {
  const { publication } = item;
  const ja = locale === "ja";
  const canonical = `${config.siteUrl}${ja ? "/ja" : ""}/experiences/${encodeURIComponent(publication.slug)}`;
  const english = `${config.siteUrl}/experiences/${encodeURIComponent(publication.slug)}`;
  const japanese = `${config.siteUrl}/ja/experiences/${encodeURIComponent(publication.slug)}`;
  const base = publicMetadata(ja ? publication.japanese!.title : publication.publicTitle, seoDescription(ja ? publication.japanese!.lead : publication.content.lead), canonical);
  return {
    ...base,
    title: !ja && publication.slug === "community-dinner-with-locals"
      ? "Kamakura Cooking & Dinner with Locals"
      : base.title,
    // 日本語のみの商品には英語のページが無いので、hreflang の組を作らず canonical だけにする。
    alternates: publication.japaneseOnly
      ? { canonical }
      : { canonical, languages: publication.japanese && config.japaneseSiteEnabled ? { en: english, ja: japanese, "x-default": english } : { en: english, "x-default": english } },
    openGraph: { ...base.openGraph, locale: ja ? "ja_JP" : "en_US" },
    robots: config.indexingAllowed ? undefined : { index: false, follow: false },
  };
}

/** The public experience page: reads what it needs, then draws it with `SitePublicationView` (the same view the host's editor shows, #840). */
export async function SitePublicationPage({ item, cancelled = false, locale = "en", initialSelection = null }: { item: SitePublicExperience; cancelled?: boolean; locale?: "en" | "ja"; initialSelection?: SiteDetailSelection | null }) {
  const reads = await loadSitePublicationReads(item, locale);
  return <SitePublicationView item={item} cancelled={cancelled} locale={locale} initialSelection={initialSelection} settings={sitePublicationSettings()} {...reads} />;
}
