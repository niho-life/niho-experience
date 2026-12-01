import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuestReply } from "@/components/GuestReply";
import { config } from "@/lib/config";
import { translationNoticeShown } from "@/lib/translation-notice";

// Never prerendered: the flag is read per request. next.config.ts sends no-store and noindex for this path.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Reply to your host", robots: { index: false, follow: false }, referrer: "no-referrer" };

/**
 * The guest's reply page (#105, docs/guest-questions.md): the host's reply email links to `/questions/reply#t=<token>`.
 * The server never sees the token (it is in the fragment); the page reads it in the browser (GuestReply).
 */
type LangQuery = { searchParams?: Promise<{ lang?: string | string[] }> };

/** `?lang=ja` (the link in a Japanese guest's email, #885): the states that know no conversation yet speak Japanese too. */
async function GuestReplyInLanguage({ translationNotice, searchParams }: { translationNotice: boolean } & LangQuery) {
  return <GuestReply translationNotice={translationNotice} locale={(await searchParams)?.lang === "ja" ? "ja" : "en"} />;
}

export default function GuestReplyPage(props: LangQuery = {}) {
  if (!config.guestQuestionsEnabled && !config.personMessagesEnabled) notFound();
  return <GuestReplyInLanguage translationNotice={translationNoticeShown(config)} searchParams={props.searchParams} />;
}
