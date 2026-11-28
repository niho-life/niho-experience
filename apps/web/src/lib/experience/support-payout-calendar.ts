import { addLocalDays } from "@niho-experience/experience-domain";
import { payoutDueOn } from "@niho-experience/experience-store";

// Published by the Cabinet Office. Include substitute and citizens' holidays.
// https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html
const HOLIDAYS_BY_YEAR: Readonly<Record<string, ReadonlySet<string>>> = {
  "2026": new Set([
    "01-01", "01-12", "02-11", "02-23", "03-20", "04-29", "05-03", "05-04", "05-05",
    "05-06", "07-20", "08-11", "09-21", "09-22", "09-23", "10-12", "11-03", "11-23",
  ]),
  "2027": new Set([
    "01-01", "01-11", "02-11", "02-23", "03-21", "03-22", "04-29", "05-03", "05-04",
    "05-05", "07-19", "08-11", "09-20", "09-23", "10-11", "11-03", "11-23",
  ]),
};

export interface SupportPayoutSchedule {
  readonly dueOn: string;
  readonly bankTargetOn: string;
  readonly transferFrom: string;
  readonly payoutFrom: string;
}

function isBankBusinessDay(date: string): boolean | null {
  const holidays = HOLIDAYS_BY_YEAR[date.slice(0, 4)];
  if (!holidays) return null;
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  const monthDay = date.slice(5);
  // Banking Act Enforcement Order, Article 5.
  // https://laws.e-gov.go.jp/law/357CO0000000040#Mp-At_5
  const newYearClosure = monthDay === "12-31" || monthDay <= "01-03";
  return day !== 0 && day !== 6 && !newYearClosure && !holidays.has(monthDay);
}

function bankDayOnOrBefore(date: string): string | null {
  for (let day = date; ; day = addLocalDays(day, -1)) {
    const businessDay = isBankBusinessDay(day);
    if (businessDay === null) return null;
    if (businessDay) return day;
  }
}

export function supportPayoutSchedule(payoutMonth: string): SupportPayoutSchedule | null {
  const dueOn = payoutDueOn(payoutMonth);
  const bankTargetOn = bankDayOnOrBefore(dueOn);
  if (!bankTargetOn) return null;
  // Stripe Japan's standard bank payout normally takes one to four business days.
  // https://docs.stripe.com/payouts
  let payoutFrom = bankTargetOn;
  for (let days = 0; days < 4; days++) {
    const priorBusinessDay = bankDayOnOrBefore(addLocalDays(payoutFrom, -1));
    if (!priorBusinessDay) return null;
    payoutFrom = priorBusinessDay;
  }
  const transferFrom = bankDayOnOrBefore(addLocalDays(payoutFrom, -1));
  return transferFrom ? { dueOn, bankTargetOn, payoutFrom, transferFrom } : null;
}
