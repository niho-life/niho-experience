"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { Occurrence } from "@niho-experience/api-client";
import type { SitePublicExperience, SitePublicOffer } from "@/lib/experience/site-publications";
import { getSiteBookingApi } from "@/lib/browser-api";
import { BookingCalendar } from "@/components/BookingCalendar";
import { buttonClass } from "@/components/ui";
import { formatTime, formatYen, jstDateKey } from "@/lib/format";
import { calendarDayLabel, occurrenceStartTime } from "@/lib/experience/booking-calendar";
import { canEditSitePartyCounts, expectedSiteBookingTotalYen } from "@/lib/experience/site-booking-rules";
import { cancellationSummary } from "@/lib/experience/site-card-model";
import { bookingCloseOf } from "@/components/NextDateBand";
import { dayOption } from "@/lib/date-filter";
import { jaYen } from "@/lib/ja-catalog";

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
};

const NO_OFFERS: readonly SitePublicOffer[] = [];

/** Date, occurrence and party selection stays on the detail page; only public selector values go to /book. */
export function SitePublicationDatePicker({ item, locale, siteOrigin, bookingHref, nextDates, inquiryHref, bookingQuestion, enabled, priceFrom, ratingLabel }: Props) {
  const card = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [dialogStyle, setDialogStyle] = useState<CSSProperties>({});
  const [availability, setAvailability] = useState<{ state: "idle" | "loading" | "failed" | "ready"; occurrences: Occurrence[] }>({ state: "idle", occurrences: [] });
  const [selected, setSelected] = useState<Occurrence | null>(null);
  const pendingDate = useRef<{ readonly date: string; readonly offerId: string } | null>(null);
  const [adults, setAdults] = useState(1);
  const [children, setChildren] = useState(0);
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
  const money = (amount: number) => ja ? jaYen(amount) : formatYen(amount, locale);
  const approval = offer ? offer.acceptanceMode === "APPROVAL" : offers.length > 0 && offers.every((candidate) => candidate.acceptanceMode === "APPROVAL");
  const query = selectedOccurrence && offer && total !== null
    ? `?date=${encodeURIComponent(selectedOccurrence.date)}&offer=${encodeURIComponent(offer.id)}&adults=${selectedAdults}&children=${selectedChildren}`
    : "";
  const selectionHref = `${bookingHref}${query}`;
  const partyLabel = ja ? `大人${selectedAdults}名${selectedChildren > 0 ? `・子ども${selectedChildren}名` : ""}` : `${selectedAdults} adults${selectedChildren > 0 ? `, ${selectedChildren} children` : ""}`;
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
    pendingDate.current = date ?? null;
    setAvailability({ state: "loading", occurrences: [] });
    positionDialog();
    setOpen(true);
  }

  function closePicker() {
    dialog.current?.close();
  }

  const chooseOccurrence = useCallback((occurrence: Occurrence) => {
    const nextOffer = offersById.get(occurrence.offerId);
    if (!nextOffer || !occurrence.bookable) return;
    setSelected(occurrence);
    setAdults(nextOffer.minimumParticipants);
    setChildren(0);
  }, [offersById]);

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
      setAvailability({ state: "ready", occurrences: fresh });
      const requestedDate = pendingDate.current;
      pendingDate.current = null;
      if (requestedDate) {
        const occurrence = fresh.find((candidate) => candidate.bookable && candidate.date === requestedDate.date && candidate.offerId === requestedDate.offerId) ?? null;
        if (occurrence) chooseOccurrence(occurrence);
        else setSelected(null);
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
  }, [api, chooseOccurrence, item.publication.slug, offers, open]);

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
      <p className={ja ? "text-xs font-bold text-ink-soft" : "eyebrow"}>{ja ? "料金" : "From"}</p>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-3xl font-extrabold">{money(priceFrom)} <span className="text-sm font-normal">{ja ? "大人1名から" : "per adult"}</span>{ratingLabel ? <span className="text-sm font-bold text-moss">{ratingLabel}</span> : null}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={(event) => openPicker(event.currentTarget, undefined)} className="min-h-[60px] min-w-0 rounded-xl border border-line-strong px-3 py-2 text-left hover:bg-sand">
          <span className="block text-xs font-bold text-ink-soft">{ja ? "日にち" : "Date"}</span>
          <span className="block truncate font-extrabold">{selectedOccurrence ? calendarDayLabel(selectedOccurrence.date, locale) : ja ? "選択する" : "Choose"}</span>
        </button>
        <button type="button" onClick={(event) => openPicker(event.currentTarget, undefined)} className="min-h-[60px] min-w-0 rounded-xl border border-line-strong px-3 py-2 text-left hover:bg-sand">
          <span className="block text-xs font-bold text-ink-soft">{ja ? "人数" : "Party size"}</span>
          <span className="block truncate font-extrabold">{selectedOccurrence ? partyLabel : ja ? "選択する" : "Choose"}</span>
        </button>
      </div>
      {nextDates.length ? <div className="mt-4" aria-label={ja ? "近日の開催日" : "Upcoming dates"}>
        <p className="mb-2 text-xs font-extrabold text-ink-soft">{ja ? "近い開催日" : "Upcoming dates"}</p>
        <div className="flex flex-wrap gap-2">{nextDates.slice(0, 3).map((date) => <button key={`${date.offerId}-${date.date}`} type="button" onClick={(event) => openPicker(event.currentTarget, { date: date.date, offerId: date.offerId })} className="min-h-10 rounded-full border border-line-strong bg-white px-3 text-sm font-bold hover:bg-sand">{calendarDayLabel(date.date, locale)}</button>)}</div>
      </div> : null}
      {selectedOccurrence ? <div className="mt-4 grid gap-2 rounded-xl bg-sand p-3 text-sm">
        <p className="font-extrabold">{calendarDayLabel(selectedOccurrence.date, locale)} · {occurrenceStartTime(selectedOccurrence.startAt, locale)} JST</p>
        <p className="text-ink-soft">{ja ? `残り ${selectedOccurrence.seatsLeft} 席` : `${selectedOccurrence.seatsLeft} places left`}</p>
        <p className="flex justify-between gap-3 border-t border-line-strong pt-2"><span>{ja ? "合計" : "Total"}</span><b>{total === null ? ja ? "人数を確認してください" : "Check party size" : money(total)}</b></p>
        {cancellation ? <p className="border-t border-line-strong pt-2 text-ink-soft">{cancellation}</p> : null}
        {minimumCharge ? <p className="text-xs text-ink-soft">{minimumCharge}</p> : null}
      </div> : null}
      {button()}
      {closeLine ? <p className="mt-3 text-[0.8125rem] text-ink-soft">{closeLine}</p> : null}
    </section>
    {bookingQuestion && <div className="mt-3">{bookingQuestion}</div>}
    {inquiryHref ? <a href={inquiryHref} className="mt-3 inline-flex min-h-11 items-center font-bold text-moss underline underline-offset-4">{ja ? "ほかの日・グループの相談" : "Ask about other dates or a group"}</a> : null}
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
      <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-line bg-white px-5 py-4 sm:px-7">
        <div><h2 id="experience-date-picker-title" className="font-sans text-xl font-extrabold">{ja ? "日にちと人数を選ぶ" : "Choose a date and party size"}</h2><p className="mt-1 text-sm text-ink-soft">{ja ? `大人1名 ${money(priceFrom)}〜` : `From ${money(priceFrom)} per adult`}</p></div>
        <button type="button" autoFocus onClick={closePicker} className="grid size-11 shrink-0 place-items-center rounded-full border border-line-strong text-2xl" aria-label={ja ? "閉じる" : "Close"}>×</button>
      </div>
      <div className="grid gap-5 p-5 sm:p-7">
        <div role="group" aria-label={ja ? "開催日" : "Available dates"}>
          <BookingCalendar occurrences={availability.occurrences} value={selectedOccurrence?.date ?? ""} offerId={selectedOccurrence?.offerId ?? ""} onChange={chooseOccurrence} locale={locale} loading={availability.state === "idle" || availability.state === "loading"} failed={availability.state === "failed"} />
          {availability.state === "failed" ? <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{ja ? "開催日を読み込めませんでした。ページを再読み込みしてください。" : "We couldn’t load available dates. Reload the page to try again."}</p> : null}
        </div>
        {selectedOccurrence && offer ? <>
          <div className="grid gap-3 rounded-2xl bg-sand p-4">
            <p className="font-extrabold">{calendarDayLabel(selectedOccurrence.date, locale)} · {occurrenceStartTime(selectedOccurrence.startAt, locale)} JST</p>
            <p className="text-sm text-ink-soft">{ja ? `残り ${selectedOccurrence.seatsLeft} 席` : `${selectedOccurrence.seatsLeft} places left`}</p>
            {closeLine ? <p className="text-sm text-ink-soft">{closeLine}</p> : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <PartyStepper label={ja ? "大人" : "Adults"} value={selectedAdults} price={offer.pricing.adultPriceYen} locale={locale} disabledMinus={selectedAdults <= 0 || (selectedChildren > 0 && Boolean(offer.pricing.child?.adultRequired) && selectedAdults <= 1)} disabledPlus={partySize >= maxParty} onChange={(value) => setPartyCount("adults", value)} />
              {offer.pricing.child ? <PartyStepper label={ja ? `子ども（${offer.pricing.child.minAge}〜${offer.pricing.child.maxAge}歳）` : `Children (${offer.pricing.child.minAge}–${offer.pricing.child.maxAge})`} value={selectedChildren} price={offer.pricing.child.priceYen} locale={locale} disabledMinus={selectedChildren <= 0} disabledPlus={partySize >= maxParty} onChange={(value) => setPartyCount("children", value)} /> : null}
            </div>
            <p className="text-sm text-ink-soft">{ja ? `参加人数 ${partyLabel}` : partyLabel}</p>
            <div className="flex items-center justify-between border-t border-line-strong pt-3"><span className="font-bold">{ja ? "合計" : "Total"}</span><b className="text-lg">{total === null ? partySize < offer.minimumParticipants ? (ja ? `最低${offer.minimumParticipants}名です` : `Minimum ${offer.minimumParticipants} guests`) : (ja ? "人数を確認してください" : "Check party size") : money(total)}</b></div>
            {minimumCharge ? <p className="text-xs text-ink-soft">{minimumCharge}</p> : null}
          </div>
          <p className="text-xs text-muted">{ja ? "次の画面で連絡先と同意内容を入力します。お名前やメールアドレスはURLに含まれません。" : "Add your contact details and consent on the next page. Names and email addresses are never included in the URL."}</p>
          <a href={selectionHref || bookingHref} aria-disabled={total === null ? true : undefined} onClick={(event) => { if (total === null) event.preventDefault(); }} className={buttonClass("primary", `w-full${total === null ? " opacity-50" : ""}`)}>
            {approval ? ja ? "申込みへ進む" : "Request to book" : ja ? "予約へ進む" : "Continue to book"}
          </a>
        </> : <p className="text-sm text-ink-soft">{ja ? "開催日を選ぶと、開始時刻と参加人数を選べます。" : "Choose a date to see its start time and party size options."}</p>}
      </div>
    </dialog>
    {enabled ? <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-line bg-white px-4 py-3 lg:hidden">
      <p className="min-w-0 text-[0.9375rem]">{selectedOccurrence && total !== null ? <><b className="block truncate">{money(total)}</b><span className="block truncate text-[0.75rem] text-ink-soft">{calendarDayLabel(selectedOccurrence.date, locale)} · {partyLabel}</span></> : <><b className="text-[1.125rem]">{money(priceFrom)}</b><span className="text-[0.8125rem] text-ink-soft">{ja ? "〜 / 人" : " / adult"}{nextDates[0] ? ` · ${ja ? "次回" : "Next"} ${calendarDayLabel(nextDates[0].date, locale)}` : ""}</span></>}</p>
      {selectedOccurrence && total !== null
        ? <a href={selectionHref} className={buttonClass("primary", "w-auto min-w-[132px] whitespace-nowrap")}>{approval ? ja ? "申込みへ進む" : "Request to book" : ja ? "予約へ進む" : "Continue to book"}</a>
        : <button type="button" onClick={(event) => openPicker(event.currentTarget, undefined)} className={buttonClass("primary", "w-auto min-w-[132px] whitespace-nowrap")}>{approval ? ja ? "申込みへ進む" : "Request to book" : ja ? "日にちを選ぶ" : "Choose a date"}</button>}
    </div> : null}
  </>;
}

function PartyStepper({ label, value, price, locale, disabledMinus, disabledPlus, onChange }: {
  label: string;
  value: number;
  price: number;
  locale: "en" | "ja";
  disabledMinus: boolean;
  disabledPlus: boolean;
  onChange: (value: number) => void;
}) {
  return <div className="flex min-h-12 min-w-0 items-center justify-between gap-2 rounded-xl border border-line-strong bg-white px-3">
    <span className="min-w-0 text-sm font-bold">{label}<span className="block text-xs font-normal text-ink-soft">{locale === "ja" ? jaYen(price) : formatYen(price, locale)} {locale === "ja" ? "/人" : "each"}</span></span><div className="flex shrink-0 items-center gap-2">
      <button type="button" aria-label={`${label} −`} disabled={disabledMinus} onClick={() => onChange(Math.max(0, value - 1))} className="grid size-9 place-items-center rounded-full border border-line-strong disabled:opacity-40">−</button>
      <output className="min-w-5 text-center font-extrabold" aria-live="polite">{value}</output>
      <button type="button" aria-label={`${label} +`} disabled={disabledPlus} onClick={() => onChange(value + 1)} className="grid size-9 place-items-center rounded-full border border-line-strong disabled:opacity-40">+</button>
    </div>
  </div>;
}
