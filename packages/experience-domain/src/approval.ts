/**
 * How long the guest has to pay once an approval request is approved (#888, Epic #883 decision B): a day from the approval, not what is
 * left of the day since the request. One definition for whoever writes it (the store lengthens the hold by it) and whoever says it
 * (the office screen, the emails and the return page read it from here, never a number of their own). The reply deadline (the
 * request's own hold) is a different thing and is not this.
 */
export const APPROVAL_PAYMENT_WINDOW_SECONDS = 24 * 60 * 60;

/** The window in whole hours, as a sentence says it ("24 hours from the approval"). */
export function approvalPaymentWindowHours(): number {
  return Math.round(APPROVAL_PAYMENT_WINDOW_SECONDS / 3_600);
}
