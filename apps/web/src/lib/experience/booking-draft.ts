/*
 * 払いに進んだあと戻ったときの再開 (#884)。
 *
 * 予約の入力と、冪等の key（`clientRequestKey`）を、**同じタブの sessionStorage** に、席の確保の間だけ残す。
 * 同じ key・同じ内容で送り直すと、サーバーは同じ予約と同じ Stripe の Session を返す（二重に席を取らず、二重に支払いの画面を作らない）。
 * 残すのは入力した内容だけで、Stripe の URL・カードの情報は残さない。URL・ログ・計測には出さない。
 * 支払いが済んだ（/booking/return）・席の確保が終わった・「別の日時にする」を押したときに消す。
 */

/** 旅行者に見せる、席を確保している時間。サーバーの確保は 35 分、Stripe の Session は 30〜34 分なので、短いほうを言う。 */
export const BOOKING_HOLD_SHOWN_MS = 30 * 60_000;
/** サーバーの確保の長さ（GUEST_BOOKING_LIMITS.defaultHoldSeconds）。これを過ぎた記録は、読むときに消す。 */
export const BOOKING_HOLD_KEPT_MS = 35 * 60_000;

const PREFIX = "niho:booking-draft:v1:";
/** The server's own shape of a request key (guest-bookings.ts REQUEST_KEY). */
const REQUEST_KEY = /^[A-Za-z0-9._:-]{8,120}$/;

/** What the form needs to be filled again. The checkout request holds the same words once more, in the shape the server reads. */
export interface BookingDraftForm {
  readonly name: string;
  readonly email: string;
  /** Optional; a record kept before the phone field existed has none. */
  readonly phone?: string;
  readonly note: string;
  readonly answers: Readonly<Record<string, string | readonly string[]>>;
}

/** The chosen date, as the summary shows it (nothing here is read back by the server). */
export interface BookingDraftSummary {
  readonly date: string;
  readonly startAt: string;
  /** Optional: a record kept before the end time was kept has none. */
  readonly endAt?: string;
  readonly offerId: string;
  readonly adults: number;
  readonly children: number;
  readonly totalYen: number;
}

export interface BookingDraft {
  readonly v: 1;
  readonly slug: string;
  /**
   * `pending`: the request went out and nothing came back (a hold may exist). The form is filled and the key kept, so sending it
   * again cannot make a second hold. `pay`: checkout was opened, so the seats are held until `savedAt` + the hold.
   */
  readonly stage: "pending" | "pay";
  /** `clientRequestKey`. */
  readonly key: string;
  /** The request exactly as it was sent, without the key: the same bytes go again. */
  readonly request: Readonly<Record<string, unknown>>;
  readonly form: BookingDraftForm;
  readonly summary: BookingDraftSummary;
  /** When the request was first sent (ms since the epoch). The record is kept for the server's hold from here. */
  readonly savedAt: number;
  /**
   * When the answer came that held the seats (ms since the epoch): the hold the guest is told of is counted from here, not from the send,
   * because a request that was refused (too many tries, no payment page) held nothing. Absent until the seats are held.
   */
  readonly heldAt?: number;
  /** The language of the page that made it: the way back is offered on that language's page (a request key is not reused across languages). */
  readonly locale: "en" | "ja";
}

/** The part of `Storage` this uses, so a test can hand in a map. */
export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export const bookingDraftKey = (slug: string) => `${PREFIX}${slug}`;

/** This tab's sessionStorage, or null where the browser refuses it (private modes, blocked storage). Nothing here may throw. */
export function tabStorage(): DraftStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;
const isEpochMs = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < 8.64e15;

function readAnswers(value: unknown): BookingDraftForm["answers"] | null {
  if (!isObject(value)) return null;
  const answers: Record<string, string | string[]> = {};
  for (const [id, answer] of Object.entries(value)) {
    if (!isText(id, 64)) return null;
    if (typeof answer === "string" && answer.length <= 2000) answers[id] = answer;
    else if (Array.isArray(answer) && answer.length <= 16 && answer.every((item) => isText(item, 64))) answers[id] = [...answer];
    else return null;
  }
  return answers;
}

/** A record read back is trusted for nothing: it is checked closed, and anything else is dropped. */
function parseDraft(value: unknown, slug: string): BookingDraft | null {
  if (!isObject(value) || value.v !== 1 || value.slug !== slug) return null;
  if (value.stage !== "pending" && value.stage !== "pay") return null;
  if (typeof value.key !== "string" || !REQUEST_KEY.test(value.key)) return null;
  if (!isObject(value.request) || !isEpochMs(value.savedAt) || (value.heldAt !== undefined && !isEpochMs(value.heldAt))) return null;
  if (value.locale !== "en" && value.locale !== "ja") return null;
  const { form, summary } = value;
  if (!isObject(form) || !isText(form.name, 400) || !isText(form.email, 400) || !isText(form.note, 4000)) return null;
  if (form.phone !== undefined && !isText(form.phone, 100)) return null;
  const answers = readAnswers(form.answers);
  if (!answers) return null;
  if (!isObject(summary) || !isText(summary.date, 10) || !isText(summary.startAt, 40) || (summary.endAt !== undefined && !isText(summary.endAt, 40)) || !isText(summary.offerId, 64)
    || !isCount(summary.adults) || !isCount(summary.children) || !isCount(summary.totalYen)) return null;
  return {
    v: 1, slug, stage: value.stage, key: value.key, request: value.request, savedAt: value.savedAt, locale: value.locale, ...(value.heldAt === undefined ? {} : { heldAt: value.heldAt }),
    form: { name: form.name, email: form.email, ...(form.phone ? { phone: form.phone } : {}), note: form.note, answers },
    summary: { date: summary.date, startAt: summary.startAt, ...(summary.endAt ? { endAt: summary.endAt } : {}), offerId: summary.offerId, adults: summary.adults, children: summary.children, totalYen: summary.totalYen },
  };
}

/** This tab's record of `slug`, if it is whole and not past the server's hold. A record that is neither is removed. */
export function readBookingDraft(storage: DraftStorage | null, slug: string, now = Date.now()): BookingDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(bookingDraftKey(slug));
    if (raw === null) return null;
    const draft = raw.length <= 64 * 1024 ? parseDraft(JSON.parse(raw), slug) : null;
    if (!draft || now > bookingKeptUntil(draft) || draft.savedAt - now > 60_000) {
      storage.removeItem(bookingDraftKey(slug));
      return null;
    }
    return draft;
  } catch {
    try { storage.removeItem(bookingDraftKey(slug)); } catch { /* the storage is unusable: there is nothing to keep */ }
    return null;
  }
}

/** Keeps the record. Returns false when the browser would not (the booking goes on without a way back). */
export function writeBookingDraft(storage: DraftStorage | null, draft: BookingDraft): boolean {
  if (!storage) return false;
  try {
    storage.setItem(bookingDraftKey(draft.slug), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearBookingDraft(storage: DraftStorage | null, slug: string): void {
  try { storage?.removeItem(bookingDraftKey(slug)); } catch { /* nothing to clear */ }
}

/** The booking is done (the return page): every experience's record of this tab goes. */
export function clearAllBookingDrafts(storage: DraftStorage | null): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch { /* nothing to clear */ }
}

/** When the record is no longer worth keeping: the server's hold (35 minutes) from the later of the send and the answer that held the seats. */
export const bookingKeptUntil = (draft: Pick<BookingDraft, "savedAt" | "heldAt">): number => Math.max(draft.savedAt, draft.heldAt ?? 0) + BOOKING_HOLD_KEPT_MS;

/** When the seats stop being held, as the guest is told (ms since the epoch): 30 minutes from the answer that held them. */
export const bookingHeldUntil = (draft: Pick<BookingDraft, "savedAt" | "heldAt">): number => (draft.heldAt ?? draft.savedAt) + BOOKING_HOLD_SHOWN_MS;

/** The seats are still held (as far as the guest is told). */
export const bookingStillHeld = (draft: Pick<BookingDraft, "savedAt" | "heldAt">, now = Date.now()): boolean => now < bookingHeldUntil(draft);

/**
 * One request key per exact request: the same content sends the same key (a retry, "back from Stripe"), changed content a new one
 * (the server refuses a key used with other content). `make` makes the key.
 */
export function attemptFor(current: { signature: string; key: string } | null, signature: string, make: () => string): { signature: string; key: string } {
  return current?.signature === signature ? current : { signature, key: make() };
}
