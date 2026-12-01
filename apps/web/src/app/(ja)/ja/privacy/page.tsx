import type { Metadata } from "next";
import { PrivacyNotice } from "@/components/PrivacyNotice";
import { japaneseSiteOwnedAlternates } from "@/lib/locale-metadata";
import { JAPANESE_PRIVACY_PATH } from "@/lib/privacy-link";
import { privacyNoticeSettings } from "@/lib/privacy-notice-settings";

const JA_PRIVACY_TITLE = "プライバシー";
const JA_PRIVACY_DESCRIPTION = "予約・ホストへの質問・パートナーサイト経由の予約で、集める情報、だれが扱うか、いつまで保存するかを書いています。ホストと記事を書く方の情報も含みます。";

// 英語の /privacy と組（言語のボタン・hreflang・sitemap。`SITE_OWNED_PAIRS`）。同じ部品の日本語（#658）。
export async function generateMetadata(): Promise<Metadata> {
  return { title: JA_PRIVACY_TITLE, description: JA_PRIVACY_DESCRIPTION, alternates: await japaneseSiteOwnedAlternates(JAPANESE_PRIVACY_PATH) };
}

export default async function JapanesePrivacyPage() {
  return <PrivacyNotice {...await privacyNoticeSettings("ja")} />;
}
