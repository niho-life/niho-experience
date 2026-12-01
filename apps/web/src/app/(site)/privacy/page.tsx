import type { Metadata } from "next";
import { PrivacyNotice } from "@/components/PrivacyNotice";
import { englishAlternates } from "@/lib/locale-metadata";
import { PRIVACY_PATH } from "@/lib/privacy-link";
import { privacyNoticeSettings } from "@/lib/privacy-notice-settings";

// Indexable like the other public pages: the layout adds noindex while search publishing is off. Paired with /ja/privacy (`SITE_OWNED_PAIRS`, #892).
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Privacy",
    description: "What we keep when you book an experience or ask a host a question on this site, or book through a partner site, who handles it, and for how long.",
    alternates: await englishAlternates(PRIVACY_PATH, true),
  };
}

/** The privacy notice in English (#285). NIHO's privacy policy is linked only while EXPERIENCE_PRIVACY_POLICY_URL is set. */
export default async function PrivacyPage() {
  return <PrivacyNotice {...await privacyNoticeSettings("en")} />;
}
