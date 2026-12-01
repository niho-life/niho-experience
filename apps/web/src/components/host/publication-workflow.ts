import type { EditorItem } from "./publication-editor-items";

export type PublicationNextAction = "SAVE" | "SCHEDULE" | "PRICING" | "MANUSCRIPT" | "PHOTOS" | "SUPPORT" | "PAYMENT_CONSENT" | "EXTERNAL" | "PUBLISH" | "LIVE";

export function publicationNextAction(input: {
  readonly dirty: boolean;
  readonly blockers: readonly string[];
  readonly published: boolean;
}): PublicationNextAction {
  if (input.dirty) return "SAVE";
  const blockers = new Set(input.blockers);
  if (blockers.has("SCHEDULE_REQUIRED")) return "SCHEDULE";
  if (blockers.has("PRICE_REQUIRED") || blockers.has("CANCELLATION_TERMS_REQUIRED")) return "PRICING";
  if (blockers.has("MANUSCRIPT_REQUIRED") || blockers.has("PUBLIC_CONTENT_INVALID")) return "MANUSCRIPT";
  if (blockers.has("PHOTOS_REQUIRED")) return "PHOTOS";
  if (blockers.has("SUPPORT_CONSENT_REQUIRED")) return "SUPPORT";
  if (blockers.has("PAYMENT_REUSE_CONSENT_REQUIRED")) return "PAYMENT_CONSENT";
  if (blockers.size > 0) return "EXTERNAL";
  return input.published ? "LIVE" : "PUBLISH";
}

export function publicationCanPublish(input: {
  readonly dirty: boolean;
  readonly blockers: readonly string[];
  readonly suspended: boolean;
}): boolean {
  return !input.dirty && !input.suspended && input.blockers.length === 0;
}

/** Where a saved publication blocker is fixed: an editor item, the calendar, or a page elsewhere. */
export type PublicationBlockerDestination =
  | { readonly kind: "calendar" }
  | { readonly kind: "item"; readonly item: EditorItem }
  | { readonly kind: "href"; readonly href: string }
  | { readonly kind: "payment-consent" };

export function publicationBlockerDestination(blocker: string, hints?: {
  manuscript?: "title" | "lead" | "description" | "language";
  firstCancellationNeedsParty?: boolean;
}): PublicationBlockerDestination | null {
  switch (blocker) {
    case "SCHEDULE_REQUIRED": return { kind: "calendar" };
    // 売り方を選んでいない（受取口座がまだ無い人は SELLER_REQUIRED だけが返る）。どちらも、編集 › 販売プランで選ぶ（#891）。
    case "SELLER_REQUIRED":
    case "SALES_PLAN_REQUIRED":
    case "AGENT_CONSENT_REQUIRED":
    case "NIHO_SUPPORT_CONSENT_REQUIRED": return { kind: "item", item: "sales" };
    case "PRICE_REQUIRED": return { kind: "item", item: "price" };
    case "CANCELLATION_TERMS_REQUIRED": return { kind: "item", item: hints?.firstCancellationNeedsParty ? "party" : "cancellation" };
    case "MANUSCRIPT_REQUIRED": return { kind: "item", item: hints?.manuscript ?? "description" };
    case "PUBLIC_CONTENT_INVALID": return { kind: "item", item: "description" };
    case "PHOTOS_REQUIRED": return { kind: "item", item: "photos" };
    case "SLUG_IN_USE": return { kind: "item", item: "address" };
    case "SUPPORT_CONSENT_REQUIRED": return { kind: "href", href: "/host/settings#settings-support" };
    case "SELLER_DISCLOSURE_REQUIRED": return { kind: "href", href: "/host/seller" };
    case "NOTIFICATION_ADDRESS_REQUIRED": return { kind: "href", href: "/host/account#account-notification" };
    case "PAYMENT_REUSE_CONSENT_REQUIRED": return { kind: "payment-consent" };
    default: return null;
  }
}
