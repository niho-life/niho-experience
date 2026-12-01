import { describe, expect, it } from "vitest";
import { GUEST_CONTACT_EMAIL, guestContactHref } from "./guest-contact";

describe("the guest's way to write to NIHO (#885)", () => {
  it("opens a mail to NIHO with a subject, and with the booking's public number when it is one", () => {
    expect(GUEST_CONTACT_EMAIL).toBe("info@niho.life");
    expect(guestContactHref()).toBe("mailto:info@niho.life?subject=NIHO%20Travel");
    const number = "00000000-0000-4000-8000-000000000885";
    expect(decodeURIComponent(guestContactHref({ bookingId: number }))).toContain(`Booking reference: ${number}`);
  });

  it("never puts anything but a booking number in the body: a name or an address is left out", () => {
    for (const value of ["Sample Guest", "guest@example.com", "+81 90 0000 0000", ""]) expect(guestContactHref({ bookingId: value })).not.toContain("body=");
  });
});
