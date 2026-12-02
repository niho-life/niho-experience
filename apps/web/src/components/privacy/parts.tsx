import type { ReactNode } from "react";
import type { SiteLocale } from "@/lib/localized-content";

/**
 * The privacy notice is one component for both languages (#658, #892): the same sections in the same order, each written in the
 * reader's language. These are the settings it reads. Every optional feature is shown only while its setting is on, so the
 * notice describes what the code does and nothing more.
 */
export type PrivacyHostSettings = Readonly<{
  /** Self-registration is open (EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED). */
  registration: boolean;
  /** Hosts invite team members by email. */
  team: boolean;
  /** A host can connect Google Calendar. */
  calendar: boolean;
  /** A host can turn on push notifications. */
  push: boolean;
  /** A host can have a profile written in English with the translation service. */
  translation: boolean;
  /** Article writers sign in at /write. */
  writers: boolean;
  /** Closing a host and deleting one's account are done in the host screens (Experience host accounts and the DB, #942). */
  leaving: boolean;
}>;

export type PrivacySettings = Readonly<{
  locale: SiteLocale;
  /** NIHO's privacy policy (EXPERIENCE_PRIVACY_POLICY_URL); empty leaves the link out. */
  policyUrl: string;
  /** The GA4 tag can load (a measurement ID from NIHO's public settings). */
  analytics: boolean;
  /** NIHO Travel's own cookie-less counts on the experience pages (#945, EXPERIENCE_TRAVELER_METRICS_ENABLED). */
  trafficCounts: boolean;
  /** The inquiry form is open. */
  inquiry: boolean;
  /** Two sales plans (NIHO Support and independent sales) are open. */
  twoSalesPlans: boolean;
  /** Writing a review is open. */
  reviews: boolean;
  /** Travelers can log in with a NIHO account. */
  travelerAccounts: boolean;
  /** Visitors can write to a person introduced on the Japanese site. */
  people: boolean;
  /** The host screens are on (null: they are off, and the host and writer sections are left out). */
  host: PrivacyHostSettings | null;
}>;

export type PrivacySection = Readonly<{ id: string; title: string; body: ReactNode }>;

export const PRIVACY_LINK = "text-moss underline underline-offset-4 text-body";

/**
 * The contact for questions about personal information (owner decision 2026-12-02, #892). The notice names it in one place, so every
 * "contact us" in it (the contact section, the host section, the writer paragraph, the account) points to the same address.
 */
export const PRIVACY_CONTACT_EMAIL = "info@niho.life";

export function ContactMail() {
  return <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`} className={PRIVACY_LINK}>{PRIVACY_CONTACT_EMAIL}</a>;
}

/** The lead-in of a list item or a paragraph: who or what the sentence is about. */
export function B({ children }: { children: ReactNode }) {
  return <b className="text-ink">{children}</b>;
}

export function PrivacyList({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-2 pl-5">{children}</ul>;
}

/** A short heading inside a section (the host section has five). */
export function SubHeading({ children }: { children: ReactNode }) {
  return <h3 className="pt-2 text-label text-ink">{children}</h3>;
}

/** "a, b and c" / 「a、b、c」 */
export function joinItems(items: readonly string[], locale: SiteLocale): string {
  if (locale === "ja" || items.length < 2) return items.join("、");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
