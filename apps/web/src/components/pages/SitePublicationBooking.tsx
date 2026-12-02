"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import type { ExperienceApiClient, ExperienceCheckoutRequest, Occurrence } from "@niho-experience/api-client";
import { createClientRequestKey } from "@niho-experience/api-client";
import { getSiteBookingApi } from "@/lib/browser-api";
import { cancellationSummary, scheduleDescription } from "@/lib/experience/site-card-model";
import { attributionWithDefault, readBookingAttribution, type BookingAttribution } from "@/lib/booking-attribution";
import { bookingReturnCopy, readReturnType, type BookingReturnType } from "@/lib/booking-return-copy";
import { doNotTrackEnabled } from "@/lib/analytics";
import { embedParentOrigin, leaveFrameTo, postEmbedTop, useEmbedFrame } from "@/lib/experience/embed-frame";
import { BookingCalendar } from "@/components/BookingCalendar";
import { expectedSiteBookingTotalYen } from "@/lib/experience/site-booking-rules";
import { answersForCheckout } from "@/lib/experience/site-booking-answers";
import { attemptFor, bookingHeldUntil, bookingKeptUntil, bookingStillHeld, clearBookingDraft, readBookingDraft, tabStorage, writeBookingDraft, type BookingDraft } from "@/lib/experience/booking-draft";
import { checkoutProblem, type CheckoutFailure } from "@/lib/experience/booking-failure";
import {
  BOOKING_INPUT_LIMITS, BOOKING_PHONE_LIMITS, bookingFieldElementId, charactersLeftNote, fieldMessageForCheckoutError, fieldOfCheckoutError, normalizeBookingPhone, partyRuleNote, questionLimit, validateBookingInput,
  type BookingFieldId, type BookingFieldProblem, type BookingInputState,
} from "@/lib/experience/booking-input-limits";
import { carryAnswers, diffSaleTerms, readSaleTerms, type TermsChange } from "@/lib/experience/booking-terms-reread";
import { suggestEmailFix } from "@/lib/experience/booking-email";
import { knowBeforeRows, type ConditionRow } from "@/lib/experience/booking-conditions";
import { bookingMoney, priceBreakdown } from "@/lib/experience/booking-price";
import { bookingWhenLabel, japanClockLabel } from "@/lib/experience/booking-time";
import { privacyPath } from "@/lib/privacy-link";
import type { SitePublicExperience, SitePublicOffer, SitePublicSaleTerms } from "@/lib/experience/site-publications";
import { BOOKING_TERMS_VERSION, bookingTermsPath } from "@/lib/sales-terms";
import { siteProviderDisplayName, siteSellerDisplayName, siteSellerInformationHref } from "@/lib/experience/site-seller-information";
import { buttonClass } from "@/components/ui";
import { sendTravelerMetric } from "@/lib/traveler-metrics/client";

type QuestionAnswers = Record<string, string | string[]>;
const FIELD_LABEL = "grid min-w-0 grid-cols-1 gap-2 text-action-sm";
const FIELD_INPUT = "min-h-12 w-full min-w-0 scroll-mt-28 rounded-xl border border-line-strong px-3 text-action";
const FIELD_SELECT = `${FIELD_INPUT} truncate`;
const FIELD_TEXTAREA = "min-h-24 w-full min-w-0 scroll-mt-28 rounded-xl border border-line-strong p-3 text-body";
const FORM_FRAME = "rounded-[var(--radius-card)] border border-line bg-white p-5 sm:p-7";
const PRIMARY_BUTTON = "min-h-12 rounded-full bg-ink px-6 text-white disabled:cursor-not-allowed disabled:opacity-45 text-body";
const UNAVAILABLE = "rounded-2xl bg-sand p-5 text-muted";
const INVALID = "border-red-700";

/** What the checkout route reads beside NIHO's request: the sales plan revision, and the widget's sales channel (#638). */
type EmbedChannelFields = { salesPlanRevision?: number; salesChannel?: "embed"; embedOrigin?: string };

/** The embedded widget's steps (#638, docs/embed.md「旅行者の流れ」): 1 date and guests, 2 details, 3 pay (or done). */
type EmbedStep = 1 | 2 | 3;
type EmbedOutcome = { readonly kind: "pay"; readonly checkoutUrl: string } | { readonly kind: "done"; readonly type: BookingReturnType | null; readonly free: boolean };
export type SiteBookingSelection = { readonly date: string; readonly offerId: string; readonly adults: number; readonly children: number };

/** The request without its key: the exact bytes that are sent again when the guest comes back to pay. */
type CheckoutBody = Omit<ExperienceCheckoutRequest, "clientRequestKey"> & EmbedChannelFields & { guestPhone?: string };
/** The one request in flight (or last sent) of this page: its key, what it said, and when it first went out (the hold is counted from there). */
type Attempt = { signature: string; key: string; sentAt: number };

const NO_OFFERS: readonly SitePublicOffer[] = [];

/** The clock, read when something happens (a request goes out, an answer comes back), never while the page is drawn. */
const nowMs = (): number => Date.now();

/**
 * The booking form. `layout="page"` is the public booking page: one screen, and checkout opens on its own after the request.
 * `layout="embed"` is the widget another site frames (/embed, docs/embed.md): the same fields in three steps; payment opens
 * in the top window only from a button the traveler presses, and a booking that needs no payment ends inside the frame.
 *
 * Coming back from Stripe without paying (#884): the form and its request key are kept in this tab's sessionStorage until the
 * seats are let go (booking-draft.ts), so "back to payment" sends the same request and gets the same Session: no second hold.
 */
export function SitePublicationBooking({ item, siteOrigin, consentVersion: defaultConsentVersion, bookingsEnabled, locale = "en", attributionEnabled = false, layout = "page", preview = false, defaultAttribution, initialSelection = null, checkoutCancelled = false }: { item: SitePublicExperience; siteOrigin: string; consentVersion: string; bookingsEnabled: boolean; locale?: "en" | "ja"; attributionEnabled?: boolean; layout?: "page" | "embed"; preview?: boolean; defaultAttribution?: BookingAttribution; initialSelection?: SiteBookingSelection | null; checkoutCancelled?: boolean }) {
  const embed = layout === "embed";
  const { publication } = item;
  // The terms read again after the price, the questions or the agreement changed stand in for the page's own (#884).
  const [termsOverride, setTermsOverride] = useState<SitePublicSaleTerms | null>(null);
  const saleTerms = termsOverride ?? item.saleTerms;
  const consentVersion = saleTerms?.consentVersion ?? defaultConsentVersion;
  const ja = locale === "ja";
  // Who sells it follows the terms in view: after they are read again, the seller, the contact and the disclosure are the new ones too (#884).
  const viewItem = useMemo(() => termsOverride
    ? { ...item, saleTerms: termsOverride, sellerDisclosure: item.sellerDisclosure && item.sellerDisclosure.sellerDisplayName === termsOverride.sellerDisplayName ? item.sellerDisclosure : null }
    : item, [item, termsOverride]);
  const sellerInformationUrl = siteSellerInformationHref(viewItem, locale);
  const sellerInformationName = siteSellerDisplayName(viewItem, locale);
  const providerDisplayName = siteProviderDisplayName(viewItem, locale);
  const offers = saleTerms?.offers ?? NO_OFFERS;
  const firstOffer = offers[0];
  const [api] = useState<ExperienceApiClient>(() => getSiteBookingApi(siteOrigin, locale));
  // An offer is one 開催枠 of this experience (a schedule rule: its start time, and its price when the host set one). The
  // traveler chooses a date, and the date chooses the offer; until then the first offer stands for the terms all offers share.
  const [offerId, setOfferId] = useState(firstOffer?.id ?? "");
  const [availability, setAvailability] = useState<{ state: "loading" | "failed" | "ready"; occurrences: Occurrence[] }>({ state: "loading", occurrences: [] });
  // Counts the availability reads asked for: one on arrival, one more after a date turned out to be taken.
  const [availabilityRead, setAvailabilityRead] = useState(0);
  const loading = availability.state === "loading";
  const loadError = availability.state === "failed";
  // Every offer's dates in one calendar. One array per availability read: the calendar keeps the month the traveler turned
  // to while other fields re-render the form.
  const occurrences = useMemo(() => {
    const offerIds = new Set((saleTerms?.offers ?? []).map((item) => item.id));
    return availability.occurrences.filter((occurrence) => offerIds.has(occurrence.offerId));
  }, [availability, saleTerms]);
  const [date, setDate] = useState("");
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [phone, setPhone] = useState("");
  /** The email is checked for a typo once the guest leaves the field (not while typing). */
  const [emailLeft, setEmailLeft] = useState(false);
  /** The date and party are chosen in place and stay open until the guest says "use this" (or the link brought a date that fits): then they are the summary rows, each with a "Change". */
  const [editingTrip, setEditingTrip] = useState(true);
  const [answers, setAnswers] = useState<QuestionAnswers>({});
  const [agreed, setAgreed] = useState(false);
  const [problem, setProblem] = useState("");
  /** What the alert offers besides its words: read the terms again (when that read failed). */
  const [problemAction, setProblemAction] = useState<"terms" | null>(null);
  /** The words under the controls that need fixing (a missing answer, a name too long, what the server refused). */
  const [fieldProblems, setFieldProblems] = useState<Partial<Record<string, string>>>({});
  /** What changed in the terms the guest was shown (#884): only the changes, and which answers have to be given again. */
  const [termsChanges, setTermsChanges] = useState<{ readonly changes: readonly TermsChange[]; readonly answersReset: readonly string[] } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const attempt = useRef<Attempt | null>(null);
  /** This tab's saved booking from before this page loaded: the way back to payment. */
  const [resume, setResume] = useState<BookingDraft | null>(null);
  const [resumeNow, setResumeNow] = useState(0);
  /** What the server said when the saved request was sent again to find out: nothing yet, asking, or "not paid" with the Session's address. */
  const [resumeCheck, setResumeCheck] = useState<"unchecked" | "checking" | { readonly unpaid: string }>("unchecked");
  /** The guest arrived with a new date from the detail page: the new choice comes first, and the way back to the earlier booking is a button. */
  const [resumeDeferred, setResumeDeferred] = useState(false);
  /** The saved booking ran out while this page was open: what it held was cleared. */
  const [recordExpired, setRecordExpired] = useState(false);
  /** When the record this page wrote or read stops being kept (ms): the page clears it then, even if the screen stays open. */
  const [draftUntil, setDraftUntil] = useState<number | null>(null);
  const [cancelledNote, setCancelledNote] = useState(false);
  /** When the seats the guest chose to leave are let go: HOLD_LIMIT tells them. */
  const [releasedHoldUntil, setReleasedHoldUntil] = useState<number | null>(null);
  const [step, setStep] = useState<EmbedStep>(1);
  const [outcome, setOutcome] = useState<EmbedOutcome | null>(null);
  const embedRoot = useRef<HTMLDivElement>(null);
  const shownStep = useRef<EmbedStep>(1);
  const chosen = useRef({ date: "", offerId: "" });
  /** The link's date and party (`?date=&adults=`) are applied once: a read after the terms changed must not put them back. */
  const initialApplied = useRef(false);
  const dateHeadingId = useId();
  const idPrefix = `book${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  useEmbedFrame(embedRoot, embed);
  const offer = offers.find((candidate) => candidate.id === offerId);
  const approval = offer?.acceptanceMode === "APPROVAL";
  const selectedOccurrence = occurrences.find((occurrence) => occurrence.offerId === offerId && occurrence.date === date);
  const selectedPartyFitsSeats = !selectedOccurrence || adults + children <= selectedOccurrence.seatsLeft;
  const total = offer && selectedPartyFitsSeats ? expectedSiteBookingTotalYen(offer, adults, children) : null;
  // 無料（0円）の予約は決済に進まず、そのまま確定する。支払い前提の文言を出さない（#59）。
  const free = !approval && total === 0;
  const mode = approval ? "approval" : free ? "free" : "pay";
  const submitLabel = approval
    ? (submitting ? (ja ? "リクエストを送信中…" : "Sending your request…") : (ja ? "予約をリクエストする" : "Send booking request"))
    : free
      ? (submitting ? (ja ? "予約を確定しています…" : "Confirming your booking…") : (ja ? "無料で予約する" : "Book for free"))
      : (submitting ? (ja ? "決済を開いています…" : "Opening secure checkout…") : (ja ? "安全な決済へ進む" : "Continue to secure checkout"));
  const maxParty = Math.min(offer?.maxPartySize ?? 1, selectedOccurrence?.seatsLeft ?? offer?.maxPartySize ?? 1);
  const fieldId = (field: BookingFieldId) => bookingFieldElementId(idPrefix, field);
  const inputState = (): BookingInputState => ({
    dateChosen: Boolean(selectedOccurrence?.bookable), adults, children, minParty: offer?.minimumParticipants ?? 1, maxParty,
    hasChildPrice: Boolean(offer?.pricing.child), childNeedsAdult: Boolean(offer?.pricing.child?.adultRequired),
    name, email, phone, note, answers, questions: offer?.bookingQuestions ?? [], agreed,
  });

  // A new step starts at the frame's top: ask the parent page to scroll there (nothing else is sent).
  useEffect(() => {
    if (!embed || shownStep.current === step) return;
    shownStep.current = step;
    // A frame of fixed height (pasted as a URL only) scrolls inside itself: the new step starts at its top there too.
    window.scrollTo(0, 0);
    postEmbedTop();
  }, [embed, step]);

  useEffect(() => { chosen.current = { date, offerId }; });

  const sold = offers.length > 0;
  useEffect(() => {
    if (!sold) return;
    let active = true;
    api.getAvailability(publication.slug).then((result) => {
      if (!active) return;
      if (!result.ok) { setAvailability({ state: "failed", occurrences: [] }); setDate(""); return; }
      const freshOccurrences = result.data.occurrences.filter((occurrence) => offers.some((item) => item.id === occurrence.offerId));
      setAvailability({ state: "ready", occurrences: freshOccurrences });
      const firstRead = !initialApplied.current;
      initialApplied.current = true;
      const incoming = availabilityRead === 0 && firstRead && initialSelection && freshOccurrences.find((occurrence) => occurrence.offerId === initialSelection.offerId && occurrence.date === initialSelection.date && occurrence.bookable);
      const incomingOffer = incoming ? offers.find((item) => item.id === incoming.offerId) : undefined;
      const incomingPartyFitsSeats = incoming && initialSelection && initialSelection.adults + initialSelection.children <= incoming.seatsLeft;
      if (incoming && incomingOffer && initialSelection && incomingPartyFitsSeats && expectedSiteBookingTotalYen(incomingOffer, initialSelection.adults, initialSelection.children) !== null) {
        setDate(incoming.date);
        setOfferId(incoming.offerId);
        setAdults(initialSelection.adults);
        setChildren(initialSelection.children);
        setEditingTrip(false);
      } else {
        // What the guest chose stays while that date is still open (a read after the terms changed must not lose it).
        const keep = chosen.current.date !== "" && freshOccurrences.some((occurrence) => occurrence.offerId === chosen.current.offerId && occurrence.date === chosen.current.date && occurrence.bookable);
        if (!keep) setDate("");
      }
    }).catch(() => { if (active) { setAvailability({ state: "failed", occurrences: [] }); setDate(""); } });
    return () => { active = false; };
  }, [api, publication.slug, sold, availabilityRead, initialSelection, offers]);

  // After arriving (#884): this tab's saved booking, if there is one, is the way back to payment. Read once, in the browser only.
  // The widget keeps none (its storage is the frame's, apart from the page Stripe returns to), and a record of the other language is left alone.
  useEffect(() => {
    const saved = embed ? null : readBookingDraft(tabStorage(), publication.slug);
    if (saved && saved.locale === locale) {
      attempt.current = { signature: JSON.stringify(saved.request), key: saved.key, sentAt: saved.savedAt };
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage exists only in the browser: it is read once after hydration
      setResume(saved);
      setResumeNow(nowMs());
      setDraftUntil(bookingKeptUntil(saved));
      if (initialSelection) setResumeDeferred(true);
    }
    if (checkoutCancelled) {
      setCancelledNote(true);
      // The note is for this arrival only: a reload or a link to this page does not repeat it.
      try { const url = new URL(window.location.href); url.searchParams.delete("checkout"); window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`); } catch { /* the address stays as it is */ }
    }
  }, [publication.slug, checkoutCancelled, embed, locale, initialSelection]);

  const resumeRef = useRef<BookingDraft | null>(null);
  useEffect(() => { resumeRef.current = resume; });

  // The record is cleared when its time is up, also on a screen that stays open (a shared device must not keep the last guest's name and email).
  useEffect(() => {
    if (draftUntil === null) return;
    const wait = draftUntil - nowMs();
    const expire = () => {
      clearBookingDraft(tabStorage(), publication.slug);
      if (resumeRef.current) setRecordExpired(true);
      setResume(null);
      setDraftUntil(null);
    };
    if (wait <= 0) { expire(); return; }
    const timer = setTimeout(expire, wait + 50);
    return () => clearTimeout(timer);
  }, [draftUntil, publication.slug]);

  // The held seats run out while the guest is looking at this page: the panel says so at that moment.
  useEffect(() => {
    if (!resume || resume.stage !== "pay") return;
    const wait = bookingHeldUntil(resume) - nowMs();
    if (wait <= 0) return;
    const timer = setTimeout(() => setResumeNow(nowMs()), wait + 50);
    return () => clearTimeout(timer);
  }, [resume]);

  function focusField(field: BookingFieldId) {
    requestAnimationFrame(() => document.getElementById(fieldId(field))?.focus());
  }

  /** The words under each control that needs fixing, and the focus on the first of them. In the widget, on the step that has it. */
  function showProblems(found: readonly BookingFieldProblem[]) {
    if (found.length === 0) return;
    setFieldProblems(Object.fromEntries(found.map((entry) => [entry.field, entry.message])));
    setProblem("");
    setProblemAction(null);
    const first = found[0]!.field;
    if (embed) setStep(first === "date" || first === "party" ? 1 : 2);
    focusField(first);
  }

  function clearFieldProblem(field: BookingFieldId) {
    setFieldProblems((current) => {
      if (!(field in current)) return current;
      const rest = { ...current };
      delete rest[field];
      return rest;
    });
  }

  /** A day of the calendar, or one of its start times: the date and the offer held then. */
  function chooseOccurrence(occurrence: Occurrence) {
    const next = offers.find((item) => item.id === occurrence.offerId);
    if (!next || !occurrence.bookable) return;
    setDate(occurrence.date);
    setOfferId(next.id);
    clearFieldProblem("date");
    if (!next.pricing.child) setChildren(0);
    // A date that needs more guests than the party has: the party is brought up to the minimum, so the form is not refused for it.
    if (adults + (next.pricing.child ? children : 0) < next.minimumParticipants) setAdults(Math.max(1, next.minimumParticipants - (next.pricing.child ? children : 0)));
    // The questions belong to the experience: answers stay when the date changes, unless that offer asks something else.
    if (next.bookingQuestionsFingerprint !== offer?.bookingQuestionsFingerprint) setAnswers({});
  }

  function updateAnswer(questionId: string, value: string | string[]) {
    setAnswers((current) => ({ ...current, [questionId]: value }));
    clearFieldProblem(`question:${questionId}`);
  }

  function changeParty(kind: "adults" | "children", value: number) {
    if (kind === "adults") setAdults(value); else setChildren(value);
    clearFieldProblem("party");
  }

  function reloadDates() {
    setAvailability({ state: "loading", occurrences: [] });
    setAvailabilityRead((count) => count + 1);
  }

  /** The booking form again from what this tab kept (a hold the guest left, or a request that did not finish): the date is chosen again. */
  function restoreForm(saved: BookingDraft) {
    setName(saved.form.name);
    setEmail(saved.form.email);
    setPhone(saved.form.phone ?? "");
    setNote(saved.form.note);
    setAnswers(answersOf(saved));
    setAdults(saved.summary.adults);
    setChildren(saved.summary.children);
    setOfferId(saved.summary.offerId);
    setDate("");
  }

  /** The record of this booking: kept in this tab (never in the widget), and cleared by the page when its time is up. */
  function remember(saved: BookingDraft) {
    if (embed) return;
    if (writeBookingDraft(tabStorage(), saved)) setDraftUntil(bookingKeptUntil(saved));
  }

  function forget() {
    clearBookingDraft(tabStorage(), publication.slug);
    setDraftUntil(null);
  }

  const answersOf = (saved: BookingDraft): QuestionAnswers => Object.fromEntries(Object.entries(saved.form.answers).map(([id, value]) => [id, typeof value === "string" ? value : [...value]]));

  function startOver() {
    if (!resume) return;
    const heldUntil = bookingHeldUntil(resume);
    setReleasedHoldUntil(resume.stage === "pay" && heldUntil > nowMs() ? heldUntil : null);
    forget();
    attempt.current = null;
    restoreForm(resume);
    setResume(null);
    setResumeCheck("unchecked");
    setProblem("");
    setProblemAction(null);
    // What the calendar shows may be from before the seats were held: read it again.
    reloadDates();
  }

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!api || submitting) return;
    if (embed && (step !== 2 || preview)) return;
    const found = validateBookingInput(inputState(), locale);
    if (found.length > 0) { showProblems(found); return; }
    if (!offer || !selectedOccurrence?.bookable || total === null) return;
    // 分析 (#945)：入力がそろって、支払い（申込み）へ進んだ。名前・メール・答えは送らない。
    sendTravelerMetric({ event: "checkout_start", slug: publication.slug, locale });
    setProblem("");
    setProblemAction(null);
    setFieldProblems({});
    const answersBody = answersForCheckout(offer.bookingQuestions, answers);
    // 販売経路 (#638): the widget says it is embedded, with the framing page's origin when the browser tells it (never a path).
    // Under Do Not Track the origin is not sent, as the utm_* marks; the channel still is.
    const parentOrigin = embed && !doNotTrackEnabled(navigator.doNotTrack) ? embedParentOrigin() : null;
    const body: CheckoutBody = {
      offerId: offer.id,
      occurrenceDate: date,
      adultCount: adults,
      childCount: children,
      expectedTotalYen: total,
      bookingQuestionsFingerprint: offer.bookingQuestionsFingerprint,
      guestName: name.trim(),
      guestEmail: email.trim(),
      ...(normalizeBookingPhone(phone) ? { guestPhone: normalizeBookingPhone(phone) } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
      answers: answersBody,
      consent: { agreedVersion: consentVersion },
      ...(saleTerms?.salesPlanRevision === undefined ? {} : { salesPlanRevision: saleTerms.salesPlanRevision }),
      // 流入の印（utm_*）：最初の流入だけをメモリに持ち、Do Not Track なら送らない（lib/booking-attribution.ts）。
      // The widget's default mark (utm_source=provider, utm_medium=embed) goes under what was captured, and never with Do Not Track.
      ...(attributionEnabled ? attributionForCheckout(defaultAttribution) : {}),
      ...(embed ? { salesChannel: "embed" as const, ...(parentOrigin === null ? {} : { embedOrigin: parentOrigin }) } : {}),
    };
    // The same request keeps its key, a changed one gets a new key (the server refuses a key used with other content).
    const signature = JSON.stringify(body);
    const previous = attempt.current;
    const next = attemptFor(previous, signature, createClientRequestKey);
    const sentAt = next === previous && previous ? previous.sentAt : nowMs();
    attempt.current = { ...next, sentAt };
    // Kept before it goes out: a reload or a lost connection now finds the key again instead of making a second hold.
    const saved: BookingDraft = {
      v: 1, slug: publication.slug, stage: "pending", key: next.key, request: body, savedAt: sentAt, locale,
      form: { name, email, ...(phone ? { phone } : {}), note, answers },
      summary: { date, startAt: selectedOccurrence.startAt, endAt: selectedOccurrence.endAt, offerId: offer.id, adults, children, totalYen: total },
    };
    remember(saved);
    await sendCheckout(body, next.key, saved, false);
  }

  /**
   * Back to payment. The server has said the booking is not paid (the Session is open): the guest goes to it. A request that never finished
   * (`pending`) is sent again, byte for byte, with its key: the same booking.
   */
  async function payAgain() {
    if (!resume || submitting) return;
    setProblem("");
    setProblemAction(null);
    if (resume.stage === "pay" && typeof resumeCheck === "object") { window.location.assign(resumeCheck.unpaid); return; }
    await sendCheckout(resume.request as CheckoutBody, resume.key, resume, true);
  }

  /**
   * Is the saved booking unpaid? The same request again: an open Session answers with its address (not paid yet), a paid booking with this
   * site's return page (it ends here), and a booking whose seats are gone with a refusal. Nothing is created or charged by asking.
   */
  async function verifyResume() {
    if (!resume || submitting) return;
    setProblem("");
    setProblemAction(null);
    setResumeCheck("checking");
    await sendCheckout(resume.request as CheckoutBody, resume.key, resume, true, (url) => setResumeCheck({ unpaid: url }));
  }

  async function sendCheckout(body: CheckoutBody, key: string, saved: BookingDraft, resuming: boolean, onUnpaid?: (checkoutUrl: string) => void) {
    if (!api) return;
    setSubmitting(true);
    try {
      const result = await api.startCheckout(publication.slug, { ...body, clientRequestKey: key } as ExperienceCheckoutRequest & EmbedChannelFields);
      if (result.ok) { goToCheckout(result.checkoutUrl, saved, onUnpaid); return; }
      if (result.kind === "rejected") {
        const { error } = result;
        failed({ kind: "rejected", code: error.code, retryAfterSeconds: result.retryAfterSeconds, seatsLeft: error.seatsLeft, currentTotalYen: error.currentTotalYen, occurrenceReason: error.occurrenceReason }, error, saved, resuming);
      } else {
        failed(result.kind === "not_found" ? { kind: "not_found" } : result.kind === "network_error" ? { kind: "network_error" } : { kind: "unexpected_response" }, null, saved, resuming);
      }
    } catch {
      failed({ kind: "network_error" }, null, saved, resuming);
    } finally {
      setSubmitting(false);
    }
  }

  /**
   * Where checkout answered decides what is kept: Stripe's page keeps the booking for the way back (counted from this answer, the one that
   * held the seats), this site's own page ends it. `onUnpaid` is for asking only: it takes Stripe's address and goes nowhere.
   */
  function goToCheckout(checkoutUrl: string, saved: BookingDraft, onUnpaid?: (checkoutUrl: string) => void) {
    let target: URL;
    try { target = new URL(checkoutUrl, siteOrigin); } catch { failed({ kind: "unexpected_response" }, null, saved, false); return; }
    const paying = target.origin !== siteOrigin;
    if (paying && onUnpaid) { onUnpaid(checkoutUrl); return; }
    if (paying) remember({ ...saved, stage: "pay", heldAt: saved.heldAt ?? saved.savedAt });
    else forget();
    if (embed) { showEmbedOutcome(target); return; }
    window.location.assign(checkoutUrl);
  }

  /** What went wrong, in words (booking-failure.ts), and what happens to the form: it is never emptied. */
  function failed(failure: CheckoutFailure, error: { code: string; field?: string | null; questionId?: string | null } | null, saved: BookingDraft, resuming: boolean) {
    const held = bookingHeldUntil(saved);
    const words = checkoutProblem(failure, { locale, mode, now: nowMs(), resuming, ownHoldUntil: resuming && held > nowMs() ? held : releasedHoldUntil });
    const questions = offer?.bookingQuestions ?? [];
    const field = error ? fieldOfCheckoutError(error, questions.map((question) => question.id)) : null;
    if (words.forgetSaved) { forget(); if (words.next !== "keep") attempt.current = null; }
    // The same request cannot be sent again (its seats are gone, or the server will not take that key): the next press is a new request.
    if (words.next === "reread-dates" || words.next === "start-over") attempt.current = null;
    if (resuming) setResumeCheck("unchecked");
    const restored = resuming && words.forgetSaved;
    if (restored) { restoreForm(saved); setResume(null); }
    if (words.next === "field" && field) {
      const question = field.startsWith("question:") ? questions.find((candidate) => `question:${candidate.id}` === field) : undefined;
      setFieldProblems({ [field]: fieldMessageForCheckoutError(field, locale, question ? questionLimit(question.inputType) : undefined) });
      setProblem(words.text);
      if (embed) setStep(field === "date" || field === "party" ? 1 : 2);
      focusField(field);
      return;
    }
    setProblem(words.text);
    if (words.next === "reread-dates") {
      reloadDates();
      if (embed) setStep(1);
    } else if (words.next === "reread-terms") {
      // After the form was filled again from the record, the terms are read against what was restored, not the (empty) screen it replaced.
      void rereadTerms(restored ? { answers: answersOf(saved), offerId: saved.summary.offerId } : undefined);
    } else if (words.next === "start-over") {
      attempt.current = null;
    }
  }

  /** The price, the questions or the terms changed: read them again here, say what changed, keep what was typed (the agreement is given again). */
  async function rereadTerms(current: { answers: QuestionAnswers; offerId: string } = { answers, offerId }) {
    const before = saleTerms;
    const fresh = await readSaleTerms(siteOrigin, publication.slug);
    if (!fresh || !before) {
      setProblem(ja ? "最新の料金と条件を読み込めませんでした。お支払いは発生していません。もう一度読み込んでください。" : "We couldn’t load the latest price and terms. You haven’t been charged. Please try again.");
      setProblemAction("terms");
      return;
    }
    const changes = diffSaleTerms(before, fresh, current.offerId, locale, defaultConsentVersion);
    setTermsOverride(fresh);
    setProblemAction(null);
    setAgreed(false);
    const nextOffer = fresh.offers.find((candidate) => candidate.id === current.offerId);
    if (nextOffer) {
      const carried = carryAnswers(current.answers, nextOffer.bookingQuestions);
      setAnswers(carried.answers);
      setTermsChanges({ changes, answersReset: carried.reset.flatMap((id) => nextOffer.bookingQuestions.filter((question) => question.id === id).map((question) => question.prompt)) });
    } else {
      setOfferId(fresh.offers[0]?.id ?? "");
      setDate("");
      setTermsChanges({ changes, answersReset: [] });
      reloadDates();
    }
    // The terms in view are new: what was sent before no longer matches, so the next request is a new one.
    attempt.current = null;
    setProblem(ja ? "料金や条件が変わりました。変わった内容を確かめて、もう一度同意してください。入力した内容は残してあります。" : "The price or terms changed. Check what changed and agree again. What you entered is still here.");
  }

  /** Where checkout answered decides the last step: Stripe is paid in the top window, this site's return page ends here. */
  function showEmbedOutcome(target: URL) {
    if (target.origin !== siteOrigin) {
      setOutcome({ kind: "pay", checkoutUrl: target.href });
    } else {
      setOutcome({ kind: "done", type: readReturnType(target.searchParams.get("type")), free: target.searchParams.get("payment") === "free" });
    }
    setResume(null);
    setStep(3);
  }

  function payInTopWindow(event: MouseEvent<HTMLAnchorElement>, checkoutUrl: string) {
    // When nothing was opened (not an https address), the link itself still goes to the top window.
    if (leaveFrameTo(checkoutUrl) !== null) event.preventDefault();
  }

  function continueToDetails() {
    if (preview) return;
    const found = validateBookingInput(inputState(), locale).filter((entry) => entry.field === "date" || entry.field === "party");
    if (found.length > 0) { showProblems(found); return; }
    setProblem("");
    setProblemAction(null);
    setFieldProblems({});
    setStep(2);
  }

  // Back from Stripe's cancel: ask the server at once whether this booking is unpaid (the same request again). Only then are "back to payment"
  // and "choose another date" both offered. A page opened any other way asks when the guest presses the button.
  const autoChecked = useRef(false);
  useEffect(() => {
    if (!resume || resume.stage !== "pay" || !checkoutCancelled || autoChecked.current || resumeDeferred) return;
    autoChecked.current = true;
    void verifyResume();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the record read on arrival
  }, [resume, checkoutCancelled, resumeDeferred]);

  if (!bookingsEnabled || !saleTerms || !firstOffer) {
    const unavailable = <p role="status" className={UNAVAILABLE}>{ja ? "現在、この体験はオンライン予約できません。" : "Online booking is temporarily unavailable for this experience."}</p>;
    return embed ? <EmbedRoot rootRef={embedRoot} siteOrigin={siteOrigin}>{unavailable}</EmbedRoot> : unavailable;
  }

  const pricePerAdult = (item: SitePublicOffer) => `${bookingMoney(item.pricing.adultPriceYen, locale)} ${ja ? "/ 大人1名" : "per adult"}`;
  // The page says what the screen is for (the mock's "Confirm and pay"); the widget keeps naming the experience, as it stands alone in another site's page.
  const heading = embed
    ? <h1 className="text-title">{approval ? (ja ? `${publication.japanese!.title}の予約リクエスト` : `Request to book ${publication.publicTitle}`) : (ja ? `${publication.japanese!.title}を予約` : `Book ${publication.publicTitle}`)}</h1>
    : <h1 className="text-title">{approval ? (ja ? "リクエストを確かめて、送信へ" : "Review and send your request") : free ? (ja ? "予約を確かめて、確定へ" : "Confirm your booking") : (ja ? "予約を確かめて、支払いへ" : "Confirm and pay")}</h1>;
  // The cancellation terms and the minimum charge, as one line: beside the dates, and again where the traveler agrees to them.
  const cancellationLine = offer ? `${cancellationSummary(offer, locale)}${offer.minimumChargeableParticipants > 1 ? (ja ? ` · 最低請求人数は${offer.minimumChargeableParticipants}名` : ` · Minimum charge is ${offer.minimumChargeableParticipants} guests`) : ""}` : "";
  // Several offers are the same experience at other times: the calendar holds all their dates, and what differs between
  // them (start time, length, price) is said for the chosen date. Before a date, only what every offer shares is said.
  const oneOffer = offers.length === 1;
  const dateChosen = oneOffer || Boolean(selectedOccurrence);
  const onePrice = offers.every((item) => item.pricing.adultPriceYen === firstOffer.pricing.adultPriceYen);
  // "From": the lowest price a traveler can book now, not one of an offer without an open date.
  const open = new Set(occurrences.filter((occurrence) => occurrence.bookable).map((occurrence) => occurrence.offerId));
  const bookableOffers = offers.filter((item) => open.has(item.id));
  const lowestPrice = bookingMoney(Math.min(...(bookableOffers.length > 0 ? bookableOffers : offers).map((item) => item.pricing.adultPriceYen)), locale);
  const shownOffer = offer ?? firstOffer;
  const scheduleLine = oneOffer
    ? `${scheduleDescription(shownOffer, locale)} · ${formatDurationLabel(shownOffer.durationMinutes, locale)}`
    : dateChosen || offers.every((item) => item.durationMinutes === firstOffer.durationMinutes)
      ? `${ja ? "所要時間：" : "Duration: "}${formatDurationLabel(shownOffer.durationMinutes, locale)}`
      : null;

  const problemOf = (field: BookingFieldId) => fieldProblems[field];
  const errorId = (field: BookingFieldId) => `${fieldId(field)}-error`;
  const countId = (field: BookingFieldId) => `${fieldId(field)}-count`;
  const fieldError = (field: BookingFieldId) => problemOf(field) ? <p id={errorId(field)} className="text-red-700 text-meta">{problemOf(field)}</p> : null;
  /** The ids of the words that go with a control: its refusal and its count. */
  const describedBy = (field: BookingFieldId, length?: number, max?: number) => [problemOf(field) ? errorId(field) : null, length !== undefined && max !== undefined && charactersLeftNote(length, max, locale) ? countId(field) : null].filter(Boolean).join(" ") || undefined;
  const counter = (field: BookingFieldId, length: number, max: number) => {
    const text = charactersLeftNote(length, max, locale);
    return text ? <p id={countId(field)} aria-live="polite" className="text-muted text-meta">{text}</p> : null;
  };

  const offerAndSchedule = <>
      <div className="wrap-anywhere text-meta">
        <p className="text-body">{dateChosen || onePrice ? pricePerAdult(shownOffer) : ja ? `${lowestPrice}〜 / 大人1名` : `From ${lowestPrice} per adult`}</p>
        {dateChosen && shownOffer.name !== publication.publicTitle ? <p className="mt-1 text-muted">{shownOffer.name}</p> : null}
      </div>
      {scheduleLine ? <p className="-mt-3 text-muted text-meta">{scheduleLine}</p> : null}
        {offer ? <p className={`${scheduleLine ? "-mt-4" : "-mt-3"} text-meta text-muted`}>{cancellationLine}</p> : null}
  </>;
  const dateField = <>
      <div role="group" aria-labelledby={dateHeadingId} aria-describedby={describedBy("date")} id={fieldId("date")} tabIndex={-1} className={`${FIELD_LABEL} scroll-mt-28 focus:outline-none`}>
        <p id={dateHeadingId}>{ja ? "日にち" : "Date"}</p>
        <BookingCalendar occurrences={occurrences} value={date} offerId={offerId} onChange={chooseOccurrence} locale={locale} loading={loading} failed={loadError}
          noteOf={onePrice ? undefined : (occurrence) => { const held = offers.find((item) => item.id === occurrence.offerId); return held ? pricePerAdult(held) : null; }} />
        {fieldError("date")}
      </div>
      {loadError ? <div role="alert" className="grid gap-2 rounded-xl bg-red-50 p-3 text-red-800 text-meta">
        <p>{ja ? "空き状況を読み込めませんでした。お支払いは発生していません。" : "We couldn’t load the available dates. You haven’t been charged."}</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1">
          <button type="button" onClick={reloadDates} className="min-h-11 underline underline-offset-4 text-action-sm">{ja ? "もう一度読み込む" : "Try again"}</button>
          <a href={`${siteOrigin}${ja ? "/ja/help" : "/help"}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4 text-action-sm">{ja ? "NIHOに問い合わせ" : "Contact NIHO"}</a>
        </p>
      </div> : null}
  </>;
  const child = offer?.pricing.child ?? null;
  // The rule of the party is always said under the counts, so a button that refuses is not the first the guest hears of it (#884).
  const partyDescribedBy = `${fieldId("party")}-rule${problemOf("party") ? ` ${errorId("party")}` : ""}`;
  const guestCounts = <div className="grid gap-2">
        <div className="grid grid-cols-2 gap-4">
          <div className={FIELD_LABEL}>
            <label htmlFor={fieldId("party")}>{ja ? "大人の人数" : "Adults"}</label>
            <input id={fieldId("party")} type="number" inputMode="numeric" min={0} max={maxParty} value={adults} aria-invalid={Boolean(problemOf("party")) || undefined} aria-describedby={partyDescribedBy}
              onChange={(event) => changeParty("adults", Number(event.target.value))} className={`${FIELD_INPUT} ${problemOf("party") ? INVALID : ""}`} />
          </div>
          {child ? <div className={FIELD_LABEL}>
            <label htmlFor={`${fieldId("party")}-children`}>{ja ? "子どもの人数" : "Children"} ({child.minAge}–{child.maxAge}{ja ? "歳" : ""})</label>
            <input id={`${fieldId("party")}-children`} type="number" inputMode="numeric" min={0} max={maxParty} value={children} aria-invalid={Boolean(problemOf("party")) || undefined} aria-describedby={partyDescribedBy}
              onChange={(event) => changeParty("children", Number(event.target.value))} className={`${FIELD_INPUT} ${problemOf("party") ? INVALID : ""}`} />
          </div> : null}
        </div>
        <p id={`${fieldId("party")}-rule`} className="text-muted text-meta">{partyRuleNote(offer?.minimumParticipants ?? 1, maxParty, Boolean(child), Boolean(child?.adultRequired), locale)}</p>
        {fieldError("party")}
      </div>;
  const questions = offer?.bookingQuestions.map((question) => <QuestionField key={question.id} question={question} value={answers[question.id]} onChange={(value) => updateAnswer(question.id, value)} locale={locale}
    id={fieldId(`question:${question.id}`)} error={problemOf(`question:${question.id}`)} errorId={errorId(`question:${question.id}`)} countId={countId(`question:${question.id}`)} />);
  const emailFix = emailLeft ? suggestEmailFix(email) : null;
  const nameField = <div className={FIELD_LABEL}>
        <label htmlFor={fieldId("name")}>{ja ? "お名前" : "Full name"}</label>
        <input id={fieldId("name")} autoComplete="name" maxLength={BOOKING_INPUT_LIMITS.guestName} value={name} aria-invalid={Boolean(problemOf("name")) || undefined} aria-describedby={describedBy("name", name.length, BOOKING_INPUT_LIMITS.guestName)}
          onChange={(event) => { setName(event.target.value); clearFieldProblem("name"); }} className={`${FIELD_INPUT} ${problemOf("name") ? INVALID : ""}`} />
        {counter("name", name.length, BOOKING_INPUT_LIMITS.guestName)}{fieldError("name")}
      </div>;
  const emailField = <div className={FIELD_LABEL}>
        <label htmlFor={fieldId("email")}>{ja ? "メールアドレス" : "Email"}</label>
        <input id={fieldId("email")} type="email" autoComplete="email" maxLength={BOOKING_INPUT_LIMITS.guestEmail} value={email} aria-invalid={Boolean(problemOf("email")) || undefined}
          aria-describedby={[`${fieldId("email")}-help`, describedBy("email", email.length, BOOKING_INPUT_LIMITS.guestEmail), emailFix ? `${fieldId("email")}-fix` : null].filter(Boolean).join(" ")}
          onChange={(event) => { setEmail(event.target.value); clearFieldProblem("email"); setEmailLeft(false); }} onBlur={() => setEmailLeft(true)} className={`${FIELD_INPUT} ${problemOf("email") ? INVALID : ""}`} />
        <p id={`${fieldId("email")}-help`} className="text-muted text-meta">{ja ? "確認のメールをお送りします。つづりを確かめてください。" : "We send your confirmation here. Please check the spelling."}</p>
        {emailFix ? <p id={`${fieldId("email")}-fix`} className="text-meta">{ja ? `${emailFix} ではありませんか？ ` : `Did you mean ${emailFix}? `}<button type="button" onClick={() => { setEmail(emailFix); setEmailLeft(false); clearFieldProblem("email"); }} className="min-h-11 underline underline-offset-4 text-action-sm">{ja ? "こちらを使う" : "Use it"}</button></p> : null}
        {counter("email", email.length, BOOKING_INPUT_LIMITS.guestEmail)}{fieldError("email")}
      </div>;
  const phoneField = <div className={FIELD_LABEL}>
        <label htmlFor={fieldId("phone")}>{ja ? "電話番号" : "Phone"} <span className="text-muted text-body">{ja ? "（任意）" : "optional"}</span></label>
        <input id={fieldId("phone")} type="tel" inputMode="tel" autoComplete="tel" maxLength={BOOKING_PHONE_LIMITS.maxLength} placeholder="+81 90 1234 5678" value={phone} aria-invalid={Boolean(problemOf("phone")) || undefined}
          aria-describedby={`${fieldId("phone")}-help${problemOf("phone") ? ` ${errorId("phone")}` : ""}`}
          onChange={(event) => { setPhone(event.target.value); clearFieldProblem("phone"); }} className={`${FIELD_INPUT} ${problemOf("phone") ? INVALID : ""}`} />
        <p id={`${fieldId("phone")}-help`} className="text-muted text-meta">{ja ? "この回のホストにだけ見えます。国番号から入れてください。" : "Only the host of this date can see it. Start with the country code."}</p>
        {fieldError("phone")}
      </div>;
  const noteField = <div className={FIELD_LABEL}>
        <label htmlFor={fieldId("note")}>{ja ? "ホストに伝えておきたいこと" : "Anything your host should know?"} <span className="text-muted text-body">{ja ? "（任意）" : "optional"}</span></label>
        <textarea id={fieldId("note")} maxLength={BOOKING_INPUT_LIMITS.note} value={note} aria-invalid={Boolean(problemOf("note")) || undefined} aria-describedby={describedBy("note", note.length, BOOKING_INPUT_LIMITS.note)}
          onChange={(event) => { setNote(event.target.value); clearFieldProblem("note"); }} className={`${FIELD_TEXTAREA} ${problemOf("note") ? INVALID : ""}`} />
        {counter("note", note.length, BOOKING_INPUT_LIMITS.note)}{fieldError("note")}
      </div>;
  const contactFields = <>{nameField}{emailField}{phoneField}{noteField}</>;
  const totalBox = <div className="rounded-xl bg-sand p-4 text-meta">
        <div className="flex justify-between gap-3"><span>{ja ? "合計" : "Total"}</span><b>{!dateChosen && !onePrice ? ja ? "日にちを選んでください" : "Choose a date" : total === null ? ja ? "人数を確認してください" : "Check guest counts" : bookingMoney(total, locale)}</b></div>
        <p className="mt-2 text-muted">{ja ? "最低請求人数がある場合は合計に含まれます。席を確保する前に最終金額を再確認します。" : "The total includes the offer’s minimum chargeable guest count where one is set. The final amount is checked again before a seat is held."}</p>
      </div>;
  const termsChangeNotice = termsChanges ? <div role="status" className="grid gap-2 rounded-xl bg-leaf-pale p-4 text-meta">
        <b className="text-label">{ja ? "変わった内容" : "What changed"}</b>
        {termsChanges.changes.length > 0 ? <ul className="grid list-disc gap-1 pl-5">{termsChanges.changes.map((change) => <li key={change.text}>{change.text}</li>)}</ul> : <p>{ja ? "内容を確かめてください。" : "Please check the details."}</p>}
        {termsChanges.answersReset.length > 0 ? <p>{ja ? `もう一度答えてください：${termsChanges.answersReset.join("、")}` : `Please answer again: ${termsChanges.answersReset.join(", ")}`}</p> : null}
      </div> : null;
  const sellerLines = <>
      <p className="wrap-anywhere text-muted text-meta">
        {ja ? "販売者：" : "Sold by "}
        {sellerInformationUrl
          ? <a className="underline underline-offset-2 text-action" href={sellerInformationUrl} target="_blank" rel="noreferrer">{sellerInformationName}</a>
          : sellerInformationName}
      </p>
      {providerDisplayName && providerDisplayName !== sellerInformationName
        ? <p className="wrap-anywhere text-muted text-meta">{ja ? `体験のホスト：${providerDisplayName}` : `Experience host: ${providerDisplayName}`}</p>
        : null}
      {saleTerms.bookingContact === "NIHO_SUPPORT"
        ? <p className="wrap-anywhere text-muted text-meta">{ja ? "予約についての連絡先：NIHO事務局" : "Booking contact: NIHO support"}</p>
        : saleTerms.bookingContact === "PROVIDER"
          ? <p className="wrap-anywhere text-muted text-meta">{ja ? `予約についての連絡先：${providerDisplayName ?? sellerInformationName}` : `Booking contact: ${providerDisplayName ?? sellerInformationName}`}</p>
          : null}
      {saleTerms.paymentCollectedBy && !free ? <p className="wrap-anywhere text-muted text-meta">{ja ? `代金は${saleTerms.paymentCollectedBy}が販売者（${sellerInformationName}）に代わって受け取ります。` : `${saleTerms.paymentCollectedBy} receives your payment on behalf of the seller, ${sellerInformationName}.`}</p> : null}
  </>;
  const consentField = <div className="grid gap-1">
        <label className="flex items-start gap-3 text-muted text-label">
          <input id={fieldId("consent")} type="checkbox" checked={agreed} aria-invalid={Boolean(problemOf("consent")) || undefined} aria-describedby={describedBy("consent")}
            onChange={(event) => { setAgreed(event.target.checked); clearFieldProblem("consent"); }} className="mt-1 size-5 shrink-0 scroll-mt-28" />
          <span className="min-w-0 wrap-anywhere">{ja ? "上記の予約・キャンセル条件と" : "I agree to the booking and cancellation conditions shown above and the "}{consentVersion === BOOKING_TERMS_VERSION ? <><a className="underline text-action" href={bookingTermsPath(locale)} target="_blank" rel="noreferrer">{ja ? "体験の予約条件" : "Experience booking terms"}</a>{ja ? "、" : ", "}</> : null}<a className="underline text-action" href={privacyPath(locale)} target="_blank" rel="noreferrer">{ja ? "プライバシーポリシー" : "Privacy Policy"}</a>{sellerInformationUrl ? <>{ja ? "、および" : ", and "}<a className="underline underline-offset-2" href={sellerInformationUrl} target="_blank" rel="noreferrer">{ja ? `${sellerInformationName}の販売者情報` : `seller information for ${sellerInformationName}`}</a></> : null}{ja ? "に同意します。" : "."}</span>
        </label>
        {fieldError("consent")}
      </div>;
  const sellerAndConsent = <>{sellerLines}{consentField}</>;
  const problemAlert = problem ? <div role="alert" className="grid gap-2 rounded-xl bg-red-50 p-3 text-red-800 text-meta">
    <p>{problem}</p>
    {problemAction === "terms" ? <p><button type="button" onClick={() => void rereadTerms()} className="min-h-11 underline underline-offset-4 text-action-sm">{ja ? "もう一度読み込む" : "Try again"}</button></p> : null}
  </div> : null;
  const cancelledNotice = cancelledNote && !resume ? <p role="status" className="rounded-xl bg-sand p-3 text-meta">{ja ? "お支払いはキャンセルされました。お支払いは発生していません。前の席は、最長35分で自動的に空きます。日にちと人数を選び直して、もう一度お進みください。" : "Payment was cancelled. You haven’t been charged. Earlier seats are released automatically within 35 minutes. Choose your date and guests again to continue."}</p> : null;
  const submitButton = <button type="submit" disabled={!api || submitting} className={embed ? PRIMARY_BUTTON : buttonClass("primary", "min-h-[54px] w-full")}>{submitLabel}</button>;
  // What the privacy notice says is done with the details (/privacy): the host gets the name, answers and note, not the email; a phone shows only on the day.
  const dataNote = ja
    ? "お名前・回答・メモはホストに伝わります。メールアドレスはホストには伝わらず、予約のメールに使います。"
    : "Your name, answers and note go to your host. Your email isn’t shared with your host; it’s used for booking emails.";
  const submitNote = <p className="text-center text-muted text-meta">{approval
        ? (ja ? "リクエストの時点では、お支払いはありません。承認後、事務局からお支払いリンクをメールでお送りします。" : "No payment is taken when you request. If NIHO approves your request, we’ll email you a payment link.")
        : free
          ? (ja ? "お支払いは不要です。" : "No payment is needed.")
          : (ja ? "お支払いは、Stripeの安全な画面で行います。" : "Secure payment by Stripe.")} {dataNote}</p>;

  // Back from Stripe without paying, or a request that did not finish: the way back to payment, not an empty form (#884).
  const resumePanel = resume && !resumeDeferred
    ? <ResumePanel draft={resume} now={resumeNow} locale={locale} submitting={submitting} status={resumeCheck === "unchecked" ? "unchecked" : resumeCheck === "checking" ? "checking" : "unpaid"} cancelMark={checkoutCancelled}
      onPay={() => void payAgain()} onVerify={() => void verifyResume()} onStartOver={startOver}>{problemAlert}</ResumePanel>
    : null;
  // A new date came from the detail page: it comes first, and the earlier booking is one button away (#884).
  const resumeNotice = resume && resumeDeferred
    ? <p role="status" className="grid gap-1 rounded-xl bg-sand p-3 text-meta">{ja ? "前の手続きが途中です。" : "You have an earlier booking that isn’t finished."}
      <button type="button" onClick={() => setResumeDeferred(false)} className="min-h-11 justify-self-start underline underline-offset-4 text-action-sm">{ja ? "前の手続きに戻る" : "Go back to it"}</button></p>
    : recordExpired
      ? <p role="status" className="rounded-xl bg-sand p-3 text-meta">{ja ? "前の手続きの席の確保時間が過ぎたため、入力した内容を消しました。" : "The time we hold seats has passed, so what you had entered was cleared."}</p>
      : null;

  // 知っておいてください (#884, 決定 A): 同意の直前に、返金の期限（選んだ回の日時で）・参加できない条件・注意を、畳まずに出す。ページにも埋め込みにも同じ部品。
  const publicationContent = ja ? publication.japanese : null;
  const know = knowBeforeRows({
    offer: shownOffer, startAt: selectedOccurrence?.startAt ?? null, now: nowMs(), locale,
    notSuitableFor: publicationContent?.notSuitableFor ?? publication.content?.notSuitableFor,
    knowBeforeYouGo: publicationContent?.knowBeforeYouGo ?? publication.content?.knowBeforeYouGo,
  });
  const conditionRow = (row: ConditionRow) => <li key={`${row.icon}-${row.headline}`} className="flex min-w-0 gap-4"><ConditionIcon kind={row.icon} />
    <div className="min-w-0 [overflow-wrap:anywhere]"><p className={row.emphasis ? "text-label" : "text-body"}>{row.headline}</p>{row.detail ? <p className="text-muted text-meta">{row.detail}</p> : null}</div></li>;
  const knowSection = <section aria-labelledby={`${idPrefix}-know`} className="grid gap-5">
    <h2 id={`${idPrefix}-know`} className={embed ? "text-heading" : "text-section"}>{ja ? "知っておいてください" : "Good to know"}</h2>
    <ul className={embed ? "grid gap-4" : "grid gap-5 sm:grid-cols-2"}>{know.rows.map(conditionRow)}</ul>
    {know.extra.length > 0 ? <details className="group">
      <summary className="inline-flex min-h-11 cursor-pointer items-center underline underline-offset-4 text-action-sm">{ja ? `ほかの注意を見る（${know.extra.length}件）` : `See ${know.extra.length} more ${know.extra.length === 1 ? "note" : "notes"}`}</summary>
      <ul className={`mt-4 ${embed ? "grid gap-4" : "grid gap-5 sm:grid-cols-2"}`}>{know.extra.map(conditionRow)}</ul>
    </details> : null}
  </section>;

  if (!embed) {
    const tripChosen = Boolean(selectedOccurrence?.bookable);
    const tripOpen = editingTrip || !tripChosen || Boolean(problemOf("date") || problemOf("party"));
    const whenLabel = selectedOccurrence ? bookingWhenLabel({ date: selectedOccurrence.date, startAt: selectedOccurrence.startAt, endAt: selectedOccurrence.endAt }, locale) : "";
    const breakdown = offer && tripChosen ? priceBreakdown(offer, adults, children, locale) : null;
    const totalText = !dateChosen && !onePrice ? (ja ? "日にちを選んでください" : "Choose a date") : total === null ? (ja ? "人数を確認してください" : "Check guest counts") : bookingMoney(total, locale);
    const taxNote = approval ? (ja ? "税込です。リクエストを送っても、請求はありません。" : "Tax included. Sending a request doesn’t charge you.")
      : free ? (ja ? "お支払いは不要です。" : "No payment is needed.")
        : (ja ? "税込です。次の画面でお支払いになるまで、請求はありません。" : "Tax included. Nothing is charged until the next page.");
    const finishTrip = () => {
      const found = validateBookingInput(inputState(), locale).filter((entry) => entry.field === "date" || entry.field === "party");
      if (found.length > 0) { showProblems(found); return; }
      setFieldProblems({});
      setEditingTrip(false);
    };
    const changeLink = "min-h-11 shrink-0 self-center underline underline-offset-4 text-action";
    const tripSection = <section aria-labelledby={`${idPrefix}-trip`} className="grid gap-5">
      <h2 id={`${idPrefix}-trip`} className="text-section">{ja ? "日時と人数" : "Date and guests"}</h2>
      {tripOpen ? <>
        {offerAndSchedule}
        {dateField}
        {guestCounts}
        {tripChosen ? <p><button type="button" onClick={finishTrip} className={buttonClass("secondary", "w-full sm:w-auto")}>{ja ? "この内容にする" : "Use this date and party"}</button></p> : null}
      </> : <dl className="divide-y divide-line border-y border-line">
        <div className="flex items-start justify-between gap-4 py-4"><div className="min-w-0"><dt className="text-label">{ja ? "日時" : "When"}</dt><dd className="text-body text-muted">{whenLabel}</dd></div>
          <button type="button" aria-label={ja ? "日時を変更" : "Change date and time"} onClick={() => setEditingTrip(true)} className={changeLink}>{ja ? "変更" : "Change"}</button></div>
        <div className="flex items-start justify-between gap-4 py-4"><div className="min-w-0"><dt className="text-label">{ja ? "人数" : "Who"}</dt><dd className="text-body text-muted">{guestCountLabel(adults, children, locale)}</dd></div>
          <button type="button" aria-label={ja ? "人数を変更" : "Change guests"} onClick={() => setEditingTrip(true)} className={changeLink}>{ja ? "変更" : "Change"}</button></div>
      </dl>}
    </section>;
    const aboutSection = <section aria-labelledby={`${idPrefix}-about`} className="grid gap-5">
      <h2 id={`${idPrefix}-about`} className="text-section">{ja ? "あなたのこと" : "About you"}</h2>
      <div className="grid gap-5 sm:grid-cols-2 sm:items-start">{nameField}{emailField}</div>
      {phoneField}
      {questions}
      {noteField}
    </section>;
    // The send button and what goes with it: under the conditions and the consent on a phone, in the fixed column on a wide screen (one of the two shows).
    const confirmEmail = email.trim() ? <p className="wrap-anywhere text-meta">{ja ? "確認メールの送り先：" : "Confirmation goes to: "}<b className="text-label">{email.trim()}</b>{" "}
      <button type="button" onClick={() => document.getElementById(fieldId("email"))?.focus()} className="min-h-11 underline underline-offset-4 text-action-sm">{ja ? "変更" : "Change"}</button></p> : null;
    const sendBlock = <>{confirmEmail}{problemAlert}{submitButton}{submitNote}</>;
    const summaryCard = <div className="grid gap-5 rounded-[var(--radius-card)] border border-line p-6">
      <h2 className="text-section">{ja ? "料金" : "Price"}</h2>
      {breakdown && breakdown.totalYen !== null
        ? <dl className="grid gap-3 text-body">{breakdown.lines.map((line) => <div key={line.key} className="flex justify-between gap-4"><dt className="min-w-0 [overflow-wrap:anywhere]">{line.label}</dt><dd className="shrink-0 tabular-nums">{bookingMoney(line.amountYen, locale)}</dd></div>)}</dl>
        : <p className="text-muted text-meta">{ja ? "日にちと人数を選ぶと、内訳が出ます。" : "Choose a date and guests to see the breakdown."}</p>}
      <div className="flex items-baseline justify-between gap-4 border-t border-line pt-4"><span className="text-label">{ja ? "合計" : "Total"}</span><b aria-live="polite" className="text-heading tabular-nums">{totalText}</b></div>
      {breakdown?.minimumNote ? <p className="text-muted text-meta">{breakdown.minimumNote}</p> : null}
      <p className="text-muted text-meta">{taxNote}</p>
      <div className="hidden gap-5 lg:grid">{sendBlock}</div>
    </div>;
    // 決定 A: 条件 → 販売者 → 同意 を、続けて同じ欄に置く。同意の文面は変えない。ボタンを押したとき同意が無ければ、ここへ移って、下に理由を出す。
    const agreeBlock = <div className="grid gap-5">
      {termsChangeNotice}
      {knowSection}
      <div className="grid gap-3">{sellerLines}</div>
      {consentField}
      <div className="grid gap-5 lg:hidden">{sendBlock}</div>
    </div>;
    return <form onSubmit={submit} noValidate>
      {heading}
      {/* In the document the fixed column comes last (the keyboard reaches the conditions and the consent before the button); on a phone it is shown
          second, so the total is read before the conditions. */}
      {resumePanel ?? <div className="mt-8 grid gap-12 lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-x-16">
        <div className="order-1 grid min-w-0 content-start gap-12 lg:col-start-1 lg:row-start-1">
          {resumeNotice}
          {cancelledNotice}
          {tripSection}
          {aboutSection}
        </div>
        <div className="order-3 min-w-0 lg:col-start-1 lg:row-start-2">{agreeBlock}</div>
        <aside aria-label={ja ? "料金とお支払い" : "Price and payment"} className="order-2 min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:sticky lg:top-24 lg:self-start">{summaryCard}</aside>
      </div>}
    </form>;
  }

  const noPayment = approval || free;
  const stepNames = ja ? ["日にち", "お客さま情報", noPayment ? "完了" : "お支払い"] : ["Date", "Details", noPayment ? "Done" : "Pay"];
  const chosenSummary = selectedOccurrence ? <div className="grid gap-2 rounded-xl bg-sand p-4 text-meta">
    <div className="flex justify-between gap-3"><span>{ja ? "日時" : "Date"}</span><b className="text-right">{bookingWhenLabel({ date: selectedOccurrence.date, startAt: selectedOccurrence.startAt, endAt: selectedOccurrence.endAt }, locale)}</b></div>
    <div className="flex justify-between gap-3"><span>{ja ? "人数" : "Guests"}</span><b className="text-right">{guestCountLabel(adults, children, locale)}</b></div>
    <div className="flex justify-between gap-3"><span>{ja ? "合計" : "Total"}</span><b>{total === null ? "" : bookingMoney(total, locale)}</b></div>
  </div> : null;
  const done = outcome?.kind === "done" ? bookingReturnCopy(outcome.type, outcome.free, locale) : null;

  return <EmbedRoot rootRef={embedRoot} siteOrigin={siteOrigin}>
    <form onSubmit={submit} noValidate className={FORM_FRAME}>
      {heading}
      {resumePanel ?? <>
      <ol className="mt-3.5 flex list-none gap-1.5 p-0 text-muted text-caption">
        {stepNames.map((name, index) => <li key={name} aria-current={step === index + 1 ? "step" : undefined} className={`flex-1 border-t-[3px] pt-1.5 ${step === index + 1 ? "border-ink text-ink" : "border-line"}`}>{index + 1} {name}</li>)}
      </ol>
      <div className="mt-6 grid grid-cols-1 gap-5">
        {step === 1 ? <>
          {/* On top: a date that filled up brings the traveler back here, and the parent page shows the frame from its top. */}
          {problemAlert}
          {cancelledNotice}
          {offerAndSchedule}
          {dateField}
          {guestCounts}
          {totalBox}
          {preview ? <p role="status" className="rounded-xl bg-sand p-3 text-center text-muted text-meta">{ja ? "プレビューです。ここでは予約できません。" : "Preview. Booking is turned off here."}</p> : null}
          <button type="button" onClick={continueToDetails} disabled={preview || loading} className={PRIMARY_BUTTON}>{ja ? "次へ" : "Continue"}</button>
        </> : null}
        {step === 2 ? <>
          {chosenSummary}
          {questions}
          {contactFields}
          {termsChangeNotice}
          {knowSection}
          {sellerAndConsent}
          {problemAlert}
          {submitButton}
          <button type="button" onClick={() => setStep(1)} disabled={submitting} className="min-h-11 justify-self-center underline underline-offset-2 disabled:opacity-45 text-meta">{ja ? "← 戻る" : "← Back"}</button>
          {submitNote}
        </> : null}
        {step === 3 && outcome?.kind === "pay" ? <>
          <div className="rounded-xl bg-leaf-pale p-4 text-meta">
            <b className="block text-label">{ja ? "席を確保しました" : "Seats held"}</b>
            <span className="text-muted">{ja ? "これから30分間、席を確保しています。" : "Your seats are held for the next 30 minutes."}</span>
          </div>
          {chosenSummary}
          <a href={outcome.checkoutUrl} target="_top" rel="noopener noreferrer" onClick={(event) => payInTopWindow(event, outcome.checkoutUrl)} className={`${PRIMARY_BUTTON} grid place-items-center text-center`}>{ja ? "Stripeで安全に支払う" : "Pay securely on Stripe"}</a>
          <a href={outcome.checkoutUrl} target="_blank" rel="noopener noreferrer" className="justify-self-center underline underline-offset-2 text-action-sm">{ja ? "新しいタブで支払いを開く" : "Open payment in a new tab"}</a>
          <p className="text-center text-muted text-caption">{ja ? "このページを離れて、Stripeでお支払いいただきます。確認はあとでメールでお送りします。" : "You’ll leave this page to pay on Stripe. We email your confirmation afterwards."}</p>
        </> : null}
        {step === 3 && done ? <div role="status" className="rounded-xl bg-leaf-pale p-4">
          <h2 className="text-section">{done.heading}</h2>
          <p className="mt-2 text-muted">{done.lead}</p>
        </div> : null}
      </div>
      </>}
    </form>
  </EmbedRoot>;
}

/**
 * 払わずに戻ったとき（#884、モック 4）。入力は、同じタブに残してある。
 * 「お支払いは発生していません」と言い切るのは、次のときだけ: 途中で止まった手続き（決済のページを受け取っていないので払えない）、
 * サーバーが「まだ払われていない」と答えたとき（`status: "unpaid"`）、Stripe の取りやめから戻った直後（`cancelMark`）。
 * それ以外（再読み込み・別のタブで払ったかもしれない）は「途中です。続きを確かめてください」とし、サーバーに確かめてから「支払いに戻る」と
 * 「別の日時にする」を出す。確かめる = 同じ内容・同じ key で送り直す（同じ予約の答えが返るだけで、新しい席も請求も作らない）。
 * 日時・人数・あなたの「変更」は、押したあとに「席を取り直します」と確かめる（お名前やメールを変えると、同じ key では送れないため）。
 * 確かめるまで、残した記録と key は消さない。
 */
export function ResumePanel({ draft, now, locale, submitting, status = "unchecked", cancelMark = false, onPay, onVerify, onStartOver, children }: {
  draft: BookingDraft; now: number; locale: "en" | "ja"; submitting: boolean;
  /** `unchecked`: the server has not been asked; `checking`: it is being asked; `unpaid`: it said the booking is not paid. */
  status?: "unchecked" | "checking" | "unpaid";
  /** The guest has just come back from Stripe's cancel link. */
  cancelMark?: boolean;
  onPay: () => void; onVerify?: () => void; onStartOver: () => void; children?: React.ReactNode;
}) {
  const ja = locale === "ja";
  const [confirming, setConfirming] = useState<"trip" | "you" | null>(null);
  const pending = draft.stage === "pending";
  const unpaid = status === "unpaid";
  const held = bookingStillHeld(draft, now);
  const until = japanClockLabel(bookingHeldUntil(draft), locale);
  const { summary } = draft;
  const places = summary.adults + summary.children;
  // May the page say the guest has not been charged?
  const claim = pending || unpaid || (cancelMark && held);
  const [lead, text] = pending
    ? [ja ? "手続きが途中で止まりました。" : "Your booking stopped part-way.", ja ? "お支払いは発生していません。同じ内容でもう一度送っても、席が二重に取られることはありません。" : "You haven’t been charged. Sending the same details again won’t hold seats twice."]
    : claim
      ? [ja ? "お支払いは発生していません。" : "You haven’t been charged.", held
        ? (ja ? `${places}人分の席を、${until}まで確保しています。` : `Your ${places} ${places === 1 ? "place is" : "places are"} saved until ${until}.`)
        : (ja ? "席の確保が終わる時刻が近づいています。" : "The time we hold your seats is almost up.")]
      : status === "checking"
        ? [ja ? "前の手続きを確かめています…" : "Checking your earlier booking…", ""]
        : held
          ? [ja ? "前の手続きが途中です。" : "Your earlier booking isn’t finished.", ja ? "続きを確かめてください。" : "Please check where it stands."]
          : [ja ? "席の確保が終わる時刻になりました。" : "The time we hold seats has passed.", ja ? "続きを確かめてください。" : "Please check where your booking stands."];
  const payLabel = submitting ? (ja ? "決済を開いています…" : "Opening secure checkout…") : pending ? (ja ? "もう一度送る" : "Send again") : (ja ? "支払いに戻る" : "Back to payment");
  const verifying = status === "checking" || (submitting && !unpaid);
  const canChange = pending || unpaid;
  const change = (label: string, kind: "trip" | "you") => canChange ? <button type="button" aria-label={label} onClick={() => setConfirming(kind)} disabled={submitting} className="min-h-11 shrink-0 self-center underline underline-offset-4 disabled:opacity-45 text-action">{ja ? "変更" : "Change"}</button> : null;
  const row = (label: string, value: React.ReactNode, changeLabel: string, kind: "trip" | "you") => <div className="flex items-start justify-between gap-4 py-4"><div className="min-w-0 [overflow-wrap:anywhere]"><dt className="text-label">{label}</dt><dd className="text-body text-muted">{value}</dd></div>{change(changeLabel, kind)}</div>;
  // Changing the date, the party, the name or the email asks for new seats: the earlier ones stay until their time (and the earlier request is let go).
  const confirm = confirming ? <div role="group" aria-label={ja ? "変更の確認" : "Confirm the change"} className="grid gap-3 rounded-2xl bg-sand p-5">
    <p className="text-body">{confirming === "trip"
      ? (ja ? "日時や人数を変えるには、席を取り直します。" : "To change the date or guests, we hold new seats.")
      : (ja ? "お名前やメールアドレスを変えるときも、席を取り直します。" : "Changing your name or email also means holding new seats.")}
      {" "}{held && !pending ? (ja ? `いまの席は ${until} まで残ります。お支払いはまだ発生していません。` : `Your current seats stay until ${until}. You haven’t been charged.`) : (ja ? "お支払いはまだ発生していません。" : "You haven’t been charged.")}</p>
    <div className="flex flex-wrap gap-x-6 gap-y-2">
      <button type="button" onClick={onStartOver} className={buttonClass("secondary", "min-h-11")}>{ja ? "席を取り直して変える" : "Hold new seats and change"}</button>
      <button type="button" onClick={() => setConfirming(null)} className="min-h-11 underline underline-offset-4 text-action">{ja ? "やめる" : "Keep as it is"}</button>
    </div>
  </div> : null;
  return <div className="mt-8 grid max-w-xl gap-8">
    <p role="status" className={`rounded-2xl p-6 text-body ${claim && held ? "bg-leaf-pale" : "bg-sand"}`}><b className="block text-label">{lead}</b>{text}</p>
    <section className="grid gap-3">
      <h2 className="text-section">{ja ? "日時と人数" : "Your booking"}</h2>
      <dl className="divide-y divide-line border-y border-line">
        {row(ja ? "日時" : "When", bookingWhenLabel({ date: summary.date, startAt: summary.startAt, endAt: summary.endAt }, locale), ja ? "日時を変更" : "Change date and time", "trip")}
        {row(ja ? "人数" : "Who", guestCountLabel(summary.adults, summary.children, locale), ja ? "人数を変更" : "Change guests", "trip")}
        {row(ja ? "あなた" : "You", <>{draft.form.name}<br />{draft.form.email}</>, ja ? "入力を変更" : "Change your details", "you")}
      </dl>
      <p className="flex justify-between gap-4 text-body"><span className="text-label">{ja ? "合計" : "Total"}</span><b className="tabular-nums">{bookingMoney(summary.totalYen, locale)}</b></p>
    </section>
    {confirm}
    {children}
    {canChange
      ? <div className="grid gap-3">
        <button type="button" onClick={onPay} disabled={submitting} className={buttonClass("primary", "min-h-[54px] w-full")}>{payLabel}</button>
        <button type="button" onClick={() => setConfirming("trip")} disabled={submitting} className="min-h-11 justify-self-center underline underline-offset-4 disabled:opacity-45 text-action">{ja ? "別の日時にする" : "Choose another date"}</button>
      </div>
      : <button type="button" onClick={onVerify} disabled={verifying} className={buttonClass("primary", "min-h-[54px] w-full")}>{verifying ? (ja ? "確かめています…" : "Checking…") : (ja ? "続きを確かめる" : "Check where it stands")}</button>}
  </div>;
}

/** A line icon for a row of 知っておいてください (drawn here; no icon set is loaded for three shapes). */
function ConditionIcon({ kind }: { kind: ConditionRow["icon"] }) {
  const paths = kind === "calendar" ? <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>
    : kind === "alert" ? <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></>
      : <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5h.01" /></>;
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 size-6 shrink-0 fill-none stroke-current" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths}</svg>;
}

/** The widget's frame: everything the parent page sizes, ending at "Powered by" with no space below it. */
function EmbedRoot({ rootRef, siteOrigin, children }: { rootRef: React.RefObject<HTMLDivElement | null>; siteOrigin: string; children: React.ReactNode }) {
  return <div data-embed-root ref={rootRef}>
    {children}
    <p className="mt-2 text-center text-muted text-caption"><a href={siteOrigin} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">Powered by NIHO Travel</a></p>
  </div>;
}

/** The widget's message when the experience cannot be booked: 200 inside the frame, never a 404 page there. */
export function EmbedBookingUnavailable({ siteOrigin }: { siteOrigin: string }) {
  const root = useRef<HTMLDivElement>(null);
  useEmbedFrame(root, true);
  return <EmbedRoot rootRef={root} siteOrigin={siteOrigin}><p role="status" className={UNAVAILABLE}>Online booking is temporarily unavailable for this experience.</p></EmbedRoot>;
}

/** The mark sent with checkout: what this visit captured, over the widget's default; nothing at all with Do Not Track. */
function attributionForCheckout(defaultAttribution: BookingAttribution | undefined): BookingAttribution {
  return attributionWithDefault(defaultAttribution, readBookingAttribution(navigator.doNotTrack), navigator.doNotTrack);
}

function guestCountLabel(adults: number, children: number, locale: "en" | "ja"): string {
  if (locale === "ja") return [`大人${adults}人`, children > 0 ? `子ども${children}人` : ""].filter(Boolean).join("、");
  return [`${adults} ${adults === 1 ? "adult" : "adults"}`, children > 0 ? `${children} ${children === 1 ? "child" : "children"}` : ""].filter(Boolean).join(", ");
}

function formatDurationLabel(minutes: number, locale: "en" | "ja" = "en"): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours}${locale === "ja" ? "時間" : " hr"}` : "", rest ? `${rest}${locale === "ja" ? "分" : " min"}` : ""].filter(Boolean).join(" ");
}

function QuestionField({ question, value, onChange, locale = "en", id, error, errorId, countId }: { question: SitePublicOffer["bookingQuestions"][number]; value: string | string[] | undefined; onChange: (value: string | string[]) => void; locale?: "en" | "ja"; id: string; error?: string; errorId: string; countId: string }) {
  const label = `${question.prompt}${question.required ? " *" : locale === "ja" ? "（任意）" : " (optional)"}`;
  const labelId = `${id}-label`;
  const errorLine = error ? <p id={errorId} className="text-red-700 text-meta">{error}</p> : null;
  const describedBy = (counted: boolean) => [error ? errorId : null, counted ? countId : null].filter(Boolean).join(" ") || undefined;
  if (question.inputType === "SINGLE_SELECT") return <div className={FIELD_LABEL}><label id={labelId} htmlFor={id}>{label}</label><select id={id} value={typeof value === "string" ? value : ""} aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy(false)} onChange={(event) => onChange(event.target.value)} className={`${FIELD_SELECT} ${error ? INVALID : ""}`}><option value="">{locale === "ja" ? "回答を選択" : "Choose an answer"}</option>{question.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select>{question.description ? <small className="text-muted text-meta">{question.description}</small> : null}{errorLine}</div>;
  if (question.inputType === "MULTI_SELECT") return <fieldset id={id} tabIndex={-1} aria-describedby={describedBy(false)} className="grid min-w-0 scroll-mt-28 grid-cols-1 gap-2 text-meta focus:outline-none"><legend className="text-label">{label}</legend>{question.options.map((option) => <label key={option.id} className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={Array.isArray(value) && value.includes(option.id)} onChange={(event) => { const selected = new Set(Array.isArray(value) ? value : []); if (event.target.checked) selected.add(option.id); else selected.delete(option.id); onChange([...selected]); }} />{option.label}</label>)}{question.description ? <small className="text-muted">{question.description}</small> : null}{errorLine}</fieldset>;
  const textValue = typeof value === "string" ? value : "";
  const max = questionLimit(question.inputType);
  const count = charactersLeftNote(textValue.length, max, locale);
  return <div className={FIELD_LABEL}><label id={labelId} htmlFor={id}>{label}</label>{question.inputType === "LONG_TEXT"
    ? <textarea id={id} maxLength={max} value={textValue} aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy(Boolean(count))} onChange={(event) => onChange(event.target.value)} className={`${FIELD_TEXTAREA} ${error ? INVALID : ""}`} />
    : <input id={id} maxLength={max} value={textValue} aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy(Boolean(count))} onChange={(event) => onChange(event.target.value)} className={`${FIELD_INPUT} ${error ? INVALID : ""}`} />}
    {question.description ? <small className="text-muted text-meta">{question.description}</small> : null}{count ? <p id={countId} aria-live="polite" className="text-muted text-meta">{count}</p> : null}{errorLine}</div>;
}
