import { hostSections } from "./privacy/host-sections";
import type { PrivacySettings } from "./privacy/parts";
import { contactSection, travelerSections } from "./privacy/traveler-sections";

export type { PrivacyHostSettings, PrivacySettings } from "./privacy/parts";

/**
 * The privacy notice: one component for English and Japanese (#658, #892). `locale` picks the language; the sections, their order and the
 * table of contents are the same, and each section is written for its readers (privacy/traveler-sections.tsx, privacy/host-sections.tsx).
 *
 * It is the traveler notice (#285, #194), and — while the host screens are on — the host's and the writer's: the host registration form,
 * the host terms and the NIHO sign-in ask people to agree to it. It says what the code does and nothing more. The owner confirmed the
 * Japanese wording (#892); the facts behind it, and where to change them, are in docs/privacy-notice.md.
 *
 * The only difference between the languages is intended: the Japanese pages load no Google Analytics (`app/(ja)/ja/layout.tsx`), so its
 * "Visit counts" section says that and points to the English page, where the English page describes Google Analytics and holds its off switch.
 * NIHO Travel's own cookie-less counts (#945) run on both, and both describe them the same way.
 */
export function PrivacyNotice(props: Partial<PrivacySettings> & { policyUrl: string }) {
  const settings: PrivacySettings = {
    locale: "en", analytics: false, trafficCounts: false, inquiry: false, twoSalesPlans: false, reviews: false, travelerAccounts: false, people: false, host: null,
    ...props,
  };
  const ja = settings.locale === "ja";
  const sections = [...travelerSections(settings), ...hostSections(settings), contactSection(settings)];
  return (
    <div className="container-page max-w-2xl py-10 sm:py-16">
      <p className="eyebrow">{ja ? "あなたの情報の取り扱いについて" : "How we handle your details"}</p>
      <h1 className="mt-2 text-display">{ja ? "プライバシー" : "Privacy"}</h1>
      <p className="mt-4 text-muted">
        {ja
          ? `このページは、このサイトでの予約、ホストへの質問、パートナーサイト経由の予約での、情報の取り扱いについて書いています。${settings.host ? "ホストとして登録した方" + (settings.host.writers ? "、記事を書く方" : "") + "の情報は、ページの後半にあります。" : ""}`
          : `This page is about bookings you make, and questions you send to a host, on this site, and about bookings made through some of our partner sites.${settings.host ? " What we keep about people who register as hosts" + (settings.host.writers ? " or write articles" : "") + " is further down." : ""}`}
      </p>
      <nav aria-label={ja ? "このページの内容" : "On this page"} className="mt-6 rounded-xl border border-line p-4">
        <p className="text-label text-ink">{ja ? "このページの内容" : "On this page"}</p>
        <ol className="mt-2 grid gap-1.5 text-body">
          {sections.map((section) => (
            <li key={section.id}><a href={`#${section.id}`} className="text-moss underline underline-offset-4">{section.title}</a></li>
          ))}
        </ol>
      </nav>
      <div className="mt-8 divide-y divide-line">
        {sections.map((section) => (
          <section key={section.id} aria-labelledby={section.id} className="scroll-mt-24 py-6">
            <h2 id={section.id} className="text-section">{section.title}</h2>
            <div className="mt-2 space-y-3 text-muted">{section.body}</div>
          </section>
        ))}
      </div>
    </div>
  );
}
