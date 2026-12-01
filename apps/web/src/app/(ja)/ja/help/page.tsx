import type { Metadata } from "next";
import { HelpViewV1 } from "@niho/experience-presentation/v1";
import { BOOKINGS_CONTACT_QUESTION, HELP_QUESTIONS_JA, HelpFaq } from "@/components/HelpFaq";
import { ErrorState } from "@/components/States";
import { HelpEntries } from "@/components/HelpEntries";
import { bookingPagesEnabled } from "@/lib/experience/booking-access-http";
import { config } from "@/lib/config";
import { safeNihoHelpUrl } from "@/lib/safe-url";
import { getJapaneseCopy } from "@/lib/localized-content";
import { japaneseStaticMetadata } from "@/lib/locale-metadata";

const supportEmail = "info@niho.life";
const emailHref = `mailto:${supportEmail}?subject=NIHO%20Travel`;

export async function generateMetadata(): Promise<Metadata> {
  try { return await japaneseStaticMetadata("help"); }
  catch { return { title: "Japanese help unavailable", robots: { index: false, follow: false } }; }
}

export default async function JapaneseHelpPage() {
  let data;
  try {
    data = { copy: await getJapaneseCopy() };
  } catch { return <ErrorState retryHref="/ja/help" />; }
  const helpUrl = safeNihoHelpUrl(config.nihoBookingHelpUrl, config.nihoWebOrigin);
  return <>
    <HelpViewV1 copy={data.copy.copy} before={bookingPagesEnabled() ? <HelpEntries locale="ja" /> : null} model={{ primaryHref: helpUrl ?? emailHref, primaryLabelKey: helpUrl ? "help.niho" : "help.email", emailHref, emailLabel: supportEmail }} />
    <HelpFaq questions={config.nihoSupportSalesEnabled ? [BOOKINGS_CONTACT_QUESTION.ja, ...HELP_QUESTIONS_JA] : HELP_QUESTIONS_JA} title="よくある質問" />
  </>;
}
