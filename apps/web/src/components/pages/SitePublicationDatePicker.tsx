"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { Occurrence } from "@niho-experience/api-client";
import type { SitePublicExperience, SitePublicOffer } from "@/lib/experience/site-publications";
import { getSiteBookingApi } from "@/lib/browser-api";
import { BookingCalendar } from "@/components/BookingCalendar";
import { buttonClass } from "@/components/ui";
import { formatTime, jstDateKey } from "@/lib/format";
import { availabilityDays, calendarDayLabel } from "@/lib/experience/booking-calendar";
import { canEditSitePartyCounts, expectedSiteBookingTotalYen } from "@/lib/experience/site-booking-rules";
import { cancellationSummary } from "@/lib/experience/site-card-model";
import { bookingCloseOf } from "@/components/NextDateBand";
import { dayOption } from "@/lib/date-filter";
import { bookingMoney } from "@/lib/experience/booking-price";
import { bookingWhenLabel } from "@/lib/experience/booking-time";
import { partyRuleNote } from "@/lib/experience/booking-input-limits";
import { fitSiteParty, guestCountLabel } from "@/lib/experience/booking-party";
import { sendTravelerMetric } from "@/lib/traveler-metrics/client";

type Props = {
  readonly item: SitePublicExperience;
  readonly locale: "en" | "ja";
  readonly siteOrigin: string;
  readonly bookingHref: string;
  readonly nextDates: readonly Occurrence[];
  readonly inquiryHref: string | null;
  readonly bookingQuestion?: ReactNode;
  readonly enabled: boolean;
  readonly priceFrom: number;
  readonly ratingLabel: string | null;
  /** The date and party the guest chose on the list (`?date=&guests=&offer=`): the dialog opens on them (#884). */
  readonly initial?: { readonly date?: string; readonly guests?: number; readonly offerId?: string } | null;
};

const NO_OFFERS: readonly SitePublicOffer[] = [];

/** Date, occurrence and party selection stays on the detail page; only public selector values go to /book. */
export function SitePublicationDatePicker({ item, locale, siteOrigin, bookingHref, nextDates, inquiryHref, bookingQuestion, enabled, priceFrom, ratingLabel, initial = null }: Props) {
  const card = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [dialogStyle, setDialogStyle] = useState<CSSProperties>({});
  const [availability, setAvailability] = useState<{ state: "idle" | "loading" | "failed" | "ready"; occurrences: Occurrence[]; days?: { readonly first: string; readonly last: string } | null }>({ state: "idle", occurrences: [] });
  const [selected, setSelected] = useState<Occurrence | null>(null);
  /** Counts the reads asked for again after the dates could not be loaded (#884). */
  const [reads, setReads] = useState(0);
  const pendingDate = useRef<{ readonly date: string; readonly offerId: string } | null>(null);
  /** いま開いた日が、一覧から持ってきた日（`?date=`）の自動の選択か。自動の選択は「日付を選んだ」と数えない（#945）。 */
  const pendingAuto = useRef(false);
  // The party the guest chose on the list (`guests`) is where the dialog starts; a date that cannot take it brings it down to fit.
  const [adults, setAdults] = useState(() => Math.max(1, Math.min(initial?.guests ?? 1, 500)));
  const [children, setChildren] = useState(0);
  /** The date from the list is used for the first opening only: later openings start empty, as they always did. */
  const initialUsed = useRef(false);
  const party = useRef({ adults: 1, children: 0 });
  /** The date the guest came with (or tapped among the next dates) is not open any more. */
  const [requestedGone, setRequestedGone] = useState(false);
  /** A day with nothing on that the guest pressed, or came with (#965): the calendar says so and offers the nearest open days. */
  const [emptyDay, setEmptyDay] = useState<string | null>(null);
  const [api] = useState(() => getSiteBookingApi(siteOrigin, locale));
  const offers = item.saleTerms?.offers ?? NO_OFFERS;
  const offersById = useMemo(() => new Map(offers.map((offer) => [offer.id, offer])), [offers]);
  const offer = selected ? offersById.get(selected.offerId) : undefined;
  const selectedOccurrence = selected && availability.state === "ready"
    ? availability.occurrences.find((occurrence) => occurrence.offerId === selected.offerId && occurrence.date === selected.date && occurrence.bookable) ?? null
    : null;
  const maxParty = offer && selectedOccurrence ? Math.min(selectedOccurrence.seatsLeft, offer.maxPartySize) : offer?.maxPartySize ?? 1;
  const partyNeedsClamp = Boolean(offer && selectedOccurrence && adults + children > maxParty);
  const selectedAdults = partyNeedsClamp && offer ? offer.minimumParticipants : adults;
  const selectedChildren = partyNeedsClamp ? 0 : children;
  const partySize = selectedAdults + selectedChildren;
  const partyFitsSeats = !selectedOccurrence || partySize <= selectedOccurrence.seatsLeft;
  const total = offer && partyFitsSeats ? expectedSiteBookingTotalYen(offer, selectedAdults, selectedChildren) : null;
  const ja = locale === "ja";
  const money = (amount: number) => bookingMoney(amount, locale);
  const approval = offer ? offer.acceptanceMode === "APPROVAL" : offers.length > 0 && offers.every((candidate) => candidate.acceptanceMode === "APPROVAL");
  const query = selectedOccurrence && offer && total !== null
    ? `?date=${encodeURIComponent(selectedOccurrence.date)}&offer=${encodeURIComponent(offer.id)}&adults=${selectedAdults}&children=${selectedChildren}`
    : "";
  const selectionHref = `${bookingHref}${query}`;
  const partyLabel = guestCountLabel(selectedAdults, selectedChildren, locale);
  const selectedClose = selectedOccurrence ? bookingCloseOf(selectedOccurrence) : null;
  const cardActionLabel = selectedOccurrence && total !== null
    ? approval ? (ja ? "申込みへ進む" : "Request to book") : (ja ? "予約へ進む" : "Continue to book")
    : approval ? (ja ? "申込みへ進む" : "Request to book") : (ja ? "日にちを選ぶ" : "Choose a date");

  function positionDialog() {
    if (typeof window === "undefined") return;
    if (window.matchMedia("(max-width: 1023px)").matches) {
      setDialogStyle({ top: "auto", right: 0, bottom: 0, left: 0, width: "100vw", maxWidth: "none" });
      return;
    }
    const rect = card.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(560, window.innerWidth - 32);
    const height = Math.min(760, window.innerHeight * 0.9);
    const left = Math.max(16, Math.min(rect.left, window.innerWidth - width - 16));
    const top = Math.max(16, Math.min(rect.bottom + 8, window.innerHeight - height - 16));
    setDialogStyle({ top, left, width, maxWidth: width });
  }

  function openPicker(trigger: HTMLElement, date?: { readonly date: string; readonly offerId: string }) {
    opener.current = trigger;
    const fromList = !date && !initialUsed.current && initial?.date ? { date: initial.date, offerId: initial.offerId ?? "" } : null;
    initialUsed.current = true;
    pendingDate.current = date ?? fromList;
    pendingAuto.current = !date && fromList !== null;
    setRequestedGone(false);
    setEmptyDay(null);
    setAvailability({ state: "loading", occurrences: [] });
    positionDialog();
    setOpen(true);
    // 分析 (#945)：日程を開いた。
    sendTravelerMetric({ event: "dates_open", slug: item.publication.slug, locale });
  }

  function closePicker() {
    dialog.current?.close();
  }

  const chooseOccurrence = useCallback((occurrence: Occurrence, counted = true) => {
    const nextOffer = offersById.get(occurrence.offerId);
    if (!nextOffer || !occurrence.bookable) return;
    setSelected(occurrence);
    setEmptyDay(null);
    // A different date keeps the party as far as the date can take it (#884); it no longer starts again from the minimum.
    const fitted = fitSiteParty(nextOffer, occurrence.seatsLeft, party.current.adults, party.current.children);
    setAdults(fitted.adults);
    setChildren(fitted.children);
    // 分析 (#945)：空きのある日を選んだ（その日と人数）。一覧から持ってきた日の自動の選択は数えない。
    if (counted) sendTravelerMetric({ event: "date_pick", slug: item.publication.slug, locale, detail: `${occurrence.date}:open`, guests: Math.min(99, Math.max(1, fitted.adults + fitted.children)) });
  }, [item.publication.slug, locale, offersById]);

  /**
   * 開催の無い日を押した (#965)：予約へは進めないまま、その日と前後の開催日を案内する。押したことは「開催なし」の日付の選択として
   * 数える。人数は付けない（人数は日を選んでから選ぶので、ここでは初期値の1でしかない）。
   */
  const pressEmptyDay = (date: string) => {
    setSelected(null);
    setRequestedGone(false);
    setEmptyDay(date);
    sendTravelerMetric({ event: "date_pick", slug: item.publication.slug, locale, detail: `${date}:none` });
  };

  useEffect(() => { party.current = { adults, children }; });

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const reposition = () => positionDialog();
    window.addEventListener("resize", reposition);
    return () => window.removeEventListener("resize", reposition);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    api.getAvailability(item.publication.slug).then((result) => {
      if (!active) return;
      if (!result.ok) {
        pendingDate.current = null;
        setAvailability({ state: "failed", occurrences: [] });
        setSelected(null);
        return;
      }
      const offerIds = new Set(offers.map((candidate) => candidate.id));
      const fresh = result.data.occurrences.filter((occurrence) => offerIds.has(occurrence.offerId));
      // The days this read speaks for (#965): only there does a day with no occurrence have nothing on.
      const days = availabilityDays(result.data.generatedAt, result.data.windowDays);
      setAvailability({ state: "ready", occurrences: fresh, days });
      const requestedDate = pendingDate.current;
      const automatic = pendingAuto.current;
      pendingDate.current = null;
      pendingAuto.current = false;
      if (requestedDate) {
        const occurrence = fresh.find((candidate) => candidate.bookable && candidate.date === requestedDate.date && (requestedDate.offerId === "" || candidate.offerId === requestedDate.offerId)) ?? null;
        if (occurrence) chooseOccurrence(occurrence, !automatic);
        else {
          // 満席になった日は「埋まりました」。開催の無い日は暦の案内（その日と前後の開催日、#965）：読んだ範囲の中の日だけ
          // （範囲の外の日は、開催が無いとは言えない）。
          const sameDay = fresh.some((candidate) => candidate.date === requestedDate.date);
          const known = days !== null && requestedDate.date >= days.first && requestedDate.date <= days.last;
          setSelected(null);
          if (sameDay) setRequestedGone(true);
          else if (known) setEmptyDay(requestedDate.date);
          // 分析 (#945)：押した近い日が、満席か、開催の無い日だった。一覧から持ってきた日（`?date=`）の自動の選択は数えない
          // （一覧で絞り込んだことは、一覧が `date_search` として数える）。開催の無い日には人数を付けない（選ぶ前の初期値のため）。
          if (!automatic && sameDay) sendTravelerMetric({ event: "date_pick", slug: item.publication.slug, locale, detail: `${requestedDate.date}:full`, guests: Math.min(99, Math.max(1, party.current.adults + party.current.children)) });
          if (!automatic && !sameDay && known) sendTravelerMetric({ event: "date_pick", slug: item.publication.slug, locale, detail: `${requestedDate.date}:none` });
        }
      } else {
        setSelected((current) => current
          ? fresh.find((occurrence) => occurrence.bookable && occurrence.offerId === current.offerId && occurrence.date === current.date) ?? null
          : null);
      }
    }).catch(() => {
      if (active) {
        pendingDate.current = null;
        setAvailability({ state: "failed", occurrences: [] });
        setSelected(null);
      }
    });
    return () => { active = false; };
  }, [api, chooseOccurrence, item.publication.slug, locale, offers, open, reads]);

  const setPartyCount = (kind: "adults" | "children", nextValue: number) => {
    if (!offer || !selectedOccurrence) return;
    const nextAdults = kind === "adults" ? nextValue : selectedAdults;
    const nextChildren = kind === "children" ? nextValue : selectedChildren;
    if (!canEditSitePartyCounts(offer, nextAdults, nextChildren, maxParty)) return;
    setAdults(nextAdults);
    setChildren(nextChildren);
  };

  const button = (mobile = false) => <a
    href={selectionHref || bookingHref}
    onClick={(event) => {
      if (selectedOccurrence && total !== null) return;
      if (enabled && typeof dialog.current?.showModal === "function") {
        event.preventDefault();
        openPicker(event.currentTarget, undefined);
      }
    }}
    className={buttonClass("primary", mobile ? "w-auto min-w-[132px] whitespace-nowrap" : "mt-4 w-full")}
  >{cardActionLabel}</a>;

  const closeLine = selectedClose
    ? `${ja ? "予約締切：" : "Book by "}${dayOption(jstDateKey(selectedClose), locale).label} · ${formatTime(selectedClose, locale)} JST`
    : null;
  const cancellation = offer ? cancellationSummary(offer, locale) : null;
  const minimumCharge = offer && offer.minimumChargeableParticipants > 1
    ? ja ? `最低請求人数 ${offer.minimumChargeableParticipants}名` : `Minimum charge: ${offer.minimumChargeableParticipants} guests`
    : null;

  return <>
    <section ref={card} id="book" aria-label={ja ? "予約" : "Booking"} className="rounded-[var(--radius-card)] border border-line bg-white p-5">
      <p className={ja ? "text-muted text-caption" : "eyebrow"}>{ja ? "料金" : "From"}</p>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-title">{money(priceFrom)} <span className="text-meta">{ja ? "大人1名から" : "per adult"}</span>{ratingLabel ? <span className="text-moss text-meta">{ratingLabel}</span> : null}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={(event) => openPicker(event.currentTarget, undefined)} className="min-h-[60px] min-w-0 rounded-xl border border-line-strong px-3 py-2 text-left hover:bg-sand">
          <span className="block text-muted text-caption">{ja ? "日にち" : "Date"}</span>
          <span className="block truncate text-body">{selectedOccurrence ? calendarDayLabel(selectedOccurrence.date, locale) : ja ? "選択する" : "Choose"}</span>
        </button>
        <button type="button" onClick={(event) => openPicker(event.currentTarget, undefined)} className="min-h-[60px] min-w-0 rounded-xl border border-line-strong px-3 py-2 text-left hover:bg-sand">
          <span className="block text-muted text-caption">{ja ? "人数" : "Party size"}</span>
          <span className="block truncate text-body">{selectedOccurrence ? partyLabel : ja ? "選択する" : "Choose"}</span>
        </button>
      </div>
      {nextDates.length ? <div className="mt-4" aria-label={ja ? "近日の開催日" : "Upcoming dates"}>
        <p className="mb-2 text-muted text-caption">{ja ? "近い開催日" : "Upcoming dates"}</p>
        <div className="flex flex-wrap gap-2">{nextDates.slice(0, 3).map((date) => <button key={`${date.offerId}-${date.date}`} type="button" onClick={(event) => openPicker(event.currentTarget, { date: date.date, offerId: date.offerId })} className="min-h-11 rounded-full border border-line-strong bg-white px-4 hover:bg-sand text-meta">{calendarDayLabel(date.date, locale)}</button>)}</div>
      </div> : null}
      {selectedOccurrence ? <div className="mt-4 grid gap-2 rounded-xl bg-sand p-3 text-meta">
        <p className="text-body">{bookingWhenLabel({ date: selectedOccurrence.date, startAt: selectedOccurrence.startAt, endAt: selectedOccurrence.endAt }, locale)}</p>
        <p className="text-muted">{ja ? `残り ${selectedOccurrence.seatsLeft} 席` : `${selectedOccurrence.seatsLeft} places left`}</p>
        <p className="flex justify-between gap-3 border-t border-line-strong pt-2"><span>{ja ? "合計" : "Total"}</span><b>{total === null ? ja ? "人数を確認してください" : "Check party size" : money(total)}</b></p>
        {cancellation ? <p className="border-t border-line-strong pt-2 text-muted">{cancellation}</p> : null}
        {minimumCharge ? <p className="text-muted text-caption">{minimumCharge}</p> : null}
      </div> : null}
      {button()}
      {closeLine ? <p className="mt-3 text-muted text-caption">{closeLine}</p> : null}
    </section>
    {bookingQuestion && <div className="mt-3">{bookingQuestion}</div>}
    {inquiryHref ? <a href={inquiryHref} className="mt-3 inline-flex min-h-11 items-center text-moss underline underline-offset-4 text-action">{ja ? "ほかの日・グループの相談" : "Ask about other dates or a group"}</a> : null}
    <dialog
      ref={dialog}
      aria-labelledby="experience-date-picker-title"
      onClose={() => {
        setOpen(false);
        const target = opener.current;
        requestAnimationFrame(() => target?.focus());
      }}
      onClick={(event) => { if (event.target === event.currentTarget) closePicker(); }}
      style={dialogStyle}
      className="fixed m-0 max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-[22px] rounded-b-none border border-line bg-white p-0 text-ink shadow-2xl backdrop:bg-ink/45 lg:max-h-[min(90dvh,760px)] lg:rounded-[var(--radius-card)]"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-line bg-white px-6 py-4">
        <h2 id="experience-date-picker-title" className="font-sans text-section">{ja ? "日にちと人数を選ぶ" : "When, and how many?"}</h2>
        <button type="button" autoFocus onClick={closePicker} className="grid size-11 shrink-0 place-items-center rounded-full border border-line-strong text-action" aria-label={ja ? "閉じる" : "Close"}>×</button>
      </div>
      <div className="grid gap-6 p-6">
        {requestedGone ? <p role="status" className="rounded-xl bg-sand p-4 text-body">{ja ? "選んだ日時は埋まりました。別の日を選んでください。" : "The date you chose is full. Please choose another."}</p> : null}
        <div role="group" aria-label={ja ? "日にち" : "Dates"}>
          <BookingCalendar occurrences={availability.occurrences} value={selectedOccurrence?.date ?? ""} offerId={selectedOccurrence?.offerId ?? ""} onChange={chooseOccurrence} locale={locale} loading={availability.state === "idle" || availability.state === "loading"} failed={availability.state === "failed"} emptyDay={emptyDay} onEmptyDay={pressEmptyDay} emptyDays={availability.days ?? null} />
          {availability.state === "failed" ? <div role="alert" className="grid gap-1 rounded-xl bg-amber-50 p-3 text-amber-950 text-meta">
            <p>{ja ? "開催日を読み込めませんでした。" : "We couldn’t load the available dates."}</p>
            <p className="flex flex-wrap gap-x-4 gap-y-1">
              <button type="button" onClick={() => { setAvailability({ state: "loading", occurrences: [] }); setReads((count) => count + 1); }} className="min-h-11 underline underline-offset-4 text-action-sm">{ja ? "もう一度読み込む" : "Try again"}</button>
              <a href={`${siteOrigin}${ja ? "/ja/help" : "/help"}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4 text-action-sm">{ja ? "NIHOに問い合わせ" : "Contact NIHO"}</a>
            </p>
          </div> : null}
        </div>
        {selectedOccurrence && offer ? <>
          {closeLine ? <p className="text-muted text-meta">{closeLine}</p> : null}
          <div role="group" aria-label={ja ? "人数" : "Guests"} className="divide-y divide-line border-y border-line">
            <PartyRow label={ja ? "大人" : "Adults"} sub={`${money(offer.pricing.adultPriceYen)} ${ja ? "/ 1人" : "each"}`} value={selectedAdults}
              canDecrease={selectedAdults > 0 && !(selectedChildren > 0 && Boolean(offer.pricing.child?.adultRequired) && selectedAdults <= 1)} canIncrease={partySize < maxParty}
              decreaseLabel={ja ? "大人を1人減らす" : "One fewer adult"} increaseLabel={ja ? "大人を1人増やす" : "One more adult"} onChange={(value) => setPartyCount("adults", value)} />
            {offer.pricing.child ? <PartyRow label={ja ? "子ども" : "Children"} sub={`${offer.pricing.child.minAge}–${offer.pricing.child.maxAge}${ja ? "歳" : ""} · ${money(offer.pricing.child.priceYen)} ${ja ? "/ 1人" : "each"}${offer.pricing.child.adultRequired ? (ja ? " · 大人といっしょに" : " · with an adult") : ""}`} value={selectedChildren}
              canDecrease={selectedChildren > 0} canIncrease={partySize < maxParty}
              decreaseLabel={ja ? "子どもを1人減らす" : "One fewer child"} increaseLabel={ja ? "子どもを1人増やす" : "One more child"} onChange={(value) => setPartyCount("children", value)} /> : null}
          </div>
          <p className="text-muted text-meta">{partyRuleNote(offer.minimumParticipants, maxParty, Boolean(offer.pricing.child), Boolean(offer.pricing.child?.adultRequired), locale)}</p>
          {minimumCharge ? <p className="text-muted text-meta">{minimumCharge}</p> : null}
        </> : <p className="text-muted text-body">{ja ? "開催日を選ぶと、開始時刻と参加人数を選べます。" : "Choose a date to see its start time and party size options."}</p>}
      </div>
      {selectedOccurrence && offer ? <div className="sticky bottom-0 flex items-center justify-between gap-4 border-t border-line bg-white px-6 py-4">
        <p className="min-w-0"><b aria-live="polite" className="block text-heading tabular-nums">{total === null ? partySize < offer.minimumParticipants ? (ja ? `最低${offer.minimumParticipants}人です` : `Minimum ${offer.minimumParticipants} guests`) : (ja ? "人数を確認してください" : "Check party size") : money(total)}</b>
          <span className="block text-muted text-meta">{bookingWhenLabel({ date: selectedOccurrence.date, startAt: selectedOccurrence.startAt, endAt: selectedOccurrence.endAt }, locale)}</span></p>
        <a href={selectionHref || bookingHref} aria-disabled={total === null ? true : undefined} onClick={(event) => { if (total === null) event.preventDefault(); }} className={buttonClass("primary", `min-h-[54px] min-w-28 shrink-0${total === null ? " opacity-50" : ""}`)}>
          {approval ? ja ? "申込みへ進む" : "Request to book" : ja ? "次へ" : "Next"}
        </a>
      </div> : null}
    </dialog>
    {enabled ? <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-line bg-white px-4 py-3 lg:hidden">
      <p className="min-w-0 text-meta">{selectedOccurrence && total !== null ? <><b className="block truncate">{money(total)}</b><span className="block truncate text-muted text-caption">{calendarDayLabel(selectedOccurrence.date, locale)} · {partyLabel}</span></> : <><b className="text-heading">{money(priceFrom)}</b><span className="text-muted text-caption">{ja ? "〜 / 人" : " / adult"}{nextDates[0] ? ` · ${ja ? "次回" : "Next"} ${calendarDayLabel(nextDates[0].date, locale)}` : ""}</span></>}</p>
      {selectedOccurrence && total !== null
        ? <a href={selectionHref} className={buttonClass("primary", "w-auto min-w-[132px] whitespace-nowrap")}>{approval ? ja ? "申込みへ進む" : "Request to book" : ja ? "予約へ進む" : "Continue to book"}</a>
        : <button type="button" onClick={(event) => openPicker(event.currentTarget, undefined)} className={buttonClass("primary", "w-auto min-w-[132px] whitespace-nowrap")}>{approval ? ja ? "申込みへ進む" : "Request to book" : ja ? "日にちを選ぶ" : "Choose a date"}</button>}
    </div> : null}
  </>;
}

/** One row of the guests (#884): its name and price on the left, − and + at 44px on the right. */
function PartyRow({ label, sub, value, canDecrease, canIncrease, decreaseLabel, increaseLabel, onChange }: {
  label: string;
  sub: string;
  value: number;
  canDecrease: boolean;
  canIncrease: boolean;
  decreaseLabel: string;
  increaseLabel: string;
  onChange: (value: number) => void;
}) {
  const button = "grid size-11 shrink-0 place-items-center rounded-full border border-line-strong bg-white text-heading disabled:cursor-default disabled:opacity-35";
  return <div className="flex min-w-0 items-center justify-between gap-4 py-4">
    <span className="min-w-0 text-body">{label}<span className="block text-muted text-meta">{sub}</span></span>
    <div className="flex shrink-0 items-center gap-3">
      <button type="button" aria-label={decreaseLabel} disabled={!canDecrease} onClick={() => onChange(Math.max(0, value - 1))} className={button}>−</button>
      <output className="min-w-6 text-center text-heading tabular-nums" aria-live="polite">{value}</output>
      <button type="button" aria-label={increaseLabel} disabled={!canIncrease} onClick={() => onChange(value + 1)} className={button}>+</button>
    </div>
  </div>;
}
