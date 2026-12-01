/*
 * NIHO's public address for a guest who needs a person (#885): the one real way to reach NIHO besides the booking's own messages.
 * The link carries a subject and, for a booking, its public number (the reference the guest already holds), never a name,
 * an address or a phone.
 */
export const GUEST_CONTACT_EMAIL = "info@niho.life";

const BOOKING_NUMBER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function guestContactHref({ bookingId, subject = "NIHO Travel" }: { bookingId?: string | null; subject?: string } = {}): string {
  const query = [`subject=${encodeURIComponent(subject)}`];
  const number = bookingId?.trim();
  if (number && BOOKING_NUMBER.test(number)) query.push(`body=${encodeURIComponent(`Booking reference: ${number}\r\n\r\n`)}`);
  return `mailto:${GUEST_CONTACT_EMAIL}?${query.join("&")}`;
}
