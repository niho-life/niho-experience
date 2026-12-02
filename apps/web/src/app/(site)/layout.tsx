import "../globals.css";
import "@niho/experience-presentation/v1/styles.css";
import type { Metadata, Viewport } from "next";
import { AnalyticsSetup } from "@/components/Analytics";
import { ExperienceGa4Analytics } from "@/components/ExperienceGa4Analytics";
import { AttributionCapture } from "@/components/AttributionCapture";
import { TravelerMetricsSetup } from "@/components/TravelerMetrics";
import { analyticsModeForRuntime } from "@/lib/analytics";
import { CodeSiteChrome } from "@/components/SiteChrome";
import { config, isPreview } from "@/lib/config";
import { attributionEnabled } from "@/lib/attribution-enabled";
import { SITE_DESCRIPTION } from "@/lib/public-metadata";
import { SiteLocaleProvider } from "@/components/SiteLocale";
import { LanguageButton } from "@/components/site/LanguageButton";
import { getJapaneseStaticCounterparts } from "@/lib/localized-content";
import { guideCatalogForSite } from "@/lib/guide-registry";
import { guidePairLinksOf } from "@/lib/guide-pairs";
import { hostSignedIn } from "@/lib/host/signed-in";
import { loadSiteCategories } from "@/lib/site-categories";
import { siteNavigation } from "@/lib/site-nav";
import { EN_STATIC_COPY_V1 } from "@niho/experience-presentation/v1";
import { getPublicSiteAnalyticsSettings } from "@/lib/public-site-analytics";

// Every page reads environment settings (indexing, API mode, host sign-up) at
// request time, so the same build can run as preview or production.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(config.siteUrl),
    title: { default: "Meet the people of Kamakura | NIHO Travel", template: "%s | NIHO Travel" },
    description: SITE_DESCRIPTION,
    robots: config.indexingAllowed ? undefined : { index: false, follow: false },
    openGraph: { siteName: "NIHO Travel", type: "website", locale: "en_US" },
    twitter: { card: "summary" },
  };
}

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const analyticsMode = analyticsModeForRuntime(config.apiMode, config.siteUrl, config.umamiWebsiteId);
  const publicAnalytics = await getPublicSiteAnalyticsSettings();
  let counterparts: Readonly<Record<string, string>> = {};
  try { counterparts = await getJapaneseStaticCounterparts(); } catch { /* no approved JA release: expose no link */ }
  const [guides, categories, signedIn] = await Promise.all([guideCatalogForSite(), loadSiteCategories("en"), hostSignedIn()]);
  const hasCounterparts = Object.keys(counterparts).length > 0;
  const pairs = hasCounterparts ? guidePairLinksOf(guides.guides) : {};
  const navigation = siteNavigation("en", { guides: guides.guides.length > 0, categories, signedIn });

  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-white">
          Skip to content
        </a>
        <SiteLocaleProvider locale="en">
          <AnalyticsSetup mode={analyticsMode} websiteId={config.umamiWebsiteId} />
          <ExperienceGa4Analytics measurementId={publicAnalytics?.ga4MeasurementId ?? null} />
          <AttributionCapture enabled={attributionEnabled()} />
          <TravelerMetricsSetup enabled={config.travelerMetricsEnabled} />
          <CodeSiteChrome preview={isPreview ? config.mockCatalog : null} copy={EN_STATIC_COPY_V1} languageSwitch={hasCounterparts ? <LanguageButton counterparts={counterparts} pairs={pairs} /> : undefined} languageChoices={hasCounterparts ? <LanguageButton counterparts={counterparts} pairs={pairs} variant="choices" /> : undefined} navigation={navigation} signedIn={signedIn}>
            {children}
          </CodeSiteChrome>
        </SiteLocaleProvider>
      </body>
    </html>
  );
}
