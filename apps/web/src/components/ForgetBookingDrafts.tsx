"use client";

import { useEffect } from "react";
import { clearAllBookingDrafts, tabStorage } from "@/lib/experience/booking-draft";

/**
 * The booking is over (paid, free or requested): this tab's saved booking forms and request keys go (#884). Draws nothing.
 * A saved booking is only for coming back from Stripe without paying; it must not outlive the booking it was kept for.
 */
export function ForgetBookingDrafts() {
  useEffect(() => { clearAllBookingDrafts(tabStorage()); }, []);
  return null;
}
