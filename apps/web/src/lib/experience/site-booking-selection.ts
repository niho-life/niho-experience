import type { SearchParams } from "@/lib/filters";
import type { SiteBookingSelection } from "@/components/pages/SitePublicationBooking";

/** Only the public date, offer and party fields are accepted from a detail-page link. */
export function siteBookingSelectionFromSearch(search: SearchParams): SiteBookingSelection | null {
  const value = (key: string): string | null => typeof search[key] === "string" ? search[key] as string : null;
  const date = value("date");
  const offerId = value("offer");
  const adultsRaw = value("adults");
  const childrenRaw = value("children");
  const parsedDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
  if (!date || !parsedDate || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date
    || !offerId || !/^[A-Za-z0-9_-]{1,64}$/.test(offerId)
    || adultsRaw === null || !/^\d+$/.test(adultsRaw)
    || childrenRaw === null || !/^\d+$/.test(childrenRaw)) return null;
  const adults = Number(adultsRaw);
  const children = Number(childrenRaw);
  if (!Number.isSafeInteger(adults) || !Number.isSafeInteger(children)) return null;
  return { date, offerId, adults, children };
}

/** What the list put on the detail link (`?date=&guests=&offer=`): each part is checked alone, and a part that is wrong is left out. */
export type SiteDetailSelection = { readonly date?: string; readonly guests?: number; readonly offerId?: string };

export function siteDetailSelectionFromSearch(search: SearchParams): SiteDetailSelection | null {
  const value = (key: string): string | null => typeof search[key] === "string" ? search[key] as string : null;
  const date = value("date");
  const guests = value("guests");
  const offerId = value("offer");
  // An impossible date ("2026-13-45") makes an Invalid Date, and `toISOString()` of it throws: look before asking.
  const parsed = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
  const validDate = date && parsed && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
  const validGuests = guests && /^\d{1,3}$/.test(guests) && Number(guests) >= 1 && Number(guests) <= 500 ? Number(guests) : null;
  const validOffer = offerId && /^[A-Za-z0-9_-]{1,64}$/.test(offerId) ? offerId : null;
  if (!validDate && validGuests === null) return null;
  return { ...(validDate ? { date: validDate, ...(validOffer ? { offerId: validOffer } : {}) } : {}), ...(validGuests === null ? {} : { guests: validGuests }) };
}
