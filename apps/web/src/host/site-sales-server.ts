import "server-only";
import { StoreAccessDeniedError, type HostPlatformSalesKind, type HostPlatformSalesWindow, type HostSalesWindow, type HostSalesWindowOptions } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { hostSalesRepository } from "@/lib/experience/store-server";
import type { HostProvider } from "@/lib/host/providers";
import { isHostMock } from "@/lib/host/server";
import type { HostSession } from "@/lib/host/session";
import { todayInJapan } from "./format";
import type { HomeMonth } from "./home";
import { MOCK_TODAY } from "./mock/bookings";
import { MOCK_PLATFORM_SALES, MOCK_SITE_SALES } from "./mock/site-sales";
import { monthKey, salesMonthOf, type SalesMonth } from "./sales";
import { salesChartMonths, salesOverview, salesRowsForWindow, selectableSalesPeriod, type SalesOverview } from "./sales-overview";
import { ownerActor } from "./site-bookings-server";
import { japanMonthWindow, requestedSiteSalesMonth, siteHomeMonth, siteSalesPeriod } from "./site-sales";

/*
 * 売上 and ホーム's month for bookings made on this site (#91), from the experience DB's payment ledger. NIHO proves
 * the account and that it is the provider's OWNER (the console's provider list); the store checks its own current
 * OWNER membership as well (ADR 0002), as 予約 does. Behind HOST_SALES_LEDGER_ENABLED (http mode): off, without the DB,
 * or for anyone else, the screens stay as they are (the preview's synthetic ledger, or 準備中). The preview's
 * `?mock=site-sales` sign-in shows this screen from a synthetic ledger instead.
 */

export type HostSiteSalesLoad = { status: "live"; page: SalesOverview } | { status: "closed" } | { status: "error"; month: SalesMonth };
export type HostSiteHomeMonthLoad = { status: "live"; month: HomeMonth } | { status: "closed" } | { status: "error" };

interface LedgerReader {
  /** YYYY-MM-DD in Japan: the preview's fixed day in mock mode. */
  today: string;
  read: (window: HostSalesWindowOptions) => Promise<HostSalesWindow>;
  readOverview: (window: HostSalesWindowOptions) => Promise<HostSalesWindow & { platform: HostPlatformSalesWindow }>;
}

function previewWindow({ from, to }: HostSalesWindowOptions): HostSalesWindow {
  const at = (utc: string) => Date.parse(utc);
  return {
    entries: MOCK_SITE_SALES.filter((entry) => at(entry.occurredAtUtc) >= at(from) && at(entry.occurredAtUtc) < at(to)),
    firstEntryAtUtc: MOCK_SITE_SALES.at(-1)?.occurredAtUtc ?? null,
  };
}

/** Where this account's sales made here are read from; null keeps today's screen. */
function readerFor(provider: Pick<HostProvider, "id" | "actorId" | "memberRole">, session: Pick<HostSession, "mockScenario">): LedgerReader | null {
  if (provider.memberRole !== "OWNER") return null;
  if (isHostMock()) {
    if (session.mockScenario !== "site-sales") return null;
    return {
      today: MOCK_TODAY,
      read: async (window) => previewWindow(window),
      readOverview: async (window) => ({
        ...previewWindow(window),
        platform: {
          entries: MOCK_PLATFORM_SALES.filter(({ date }) => {
            const timestamp = Date.parse(`${date}T00:00:00+09:00`);
            return timestamp >= Date.parse(window.from) && timestamp < Date.parse(window.to);
          }),
          firstDate: MOCK_PLATFORM_SALES[0]?.date ?? null,
        },
      }),
    };
  }
  const sales = hostSalesRepository();
  if (!sales) return null;
  const actor = ownerActor(provider);
  const sources: HostPlatformSalesKind[] = [];
  if (config.hostAgentPayoutsEnabled) sources.push("agent");
  if (config.nihoSupportSalesEnabled) sources.push("support");
  if (config.managedSalesWebhooksEnabled) sources.push("managed");
  return {
    today: todayInJapan(Date.now()),
    read: (window) => sales.listGuestSalesForHost(actor, window),
    readOverview: (window) => sales.listSalesForHost(actor, window, sources),
  };
}

/** The store's OWNER check failing keeps today's screen, as 予約 does; anything else is a failure to read. */
function failed(error: unknown): { status: "closed" } | { status: "error" } {
  if (error instanceof StoreAccessDeniedError) return { status: "closed" };
  console.error("Experience host sales read failed", { error: error instanceof Error ? error.name : typeof error });
  return { status: "error" };
}

/**
 * 売上 for `?month=` (this month in Japan when it names none, a later one, or one before the first range):
 * the month's entries, its numbers and the months to move between.
 */
export async function loadSiteSales(provider: Pick<HostProvider, "id" | "actorId" | "memberRole">, session: Pick<HostSession, "mockScenario">, requested: unknown): Promise<HostSiteSalesLoad> {
  const reader = readerFor(provider, session);
  if (!reader) return { status: "closed" };
  const requestedMonth = requestedSiteSalesMonth(requested, reader.today);
  try {
    const current = requestedSiteSalesMonth(null, reader.today);
    const readMonth = (month: typeof current) => {
      const chart = salesChartMonths(month, current);
      return reader.readOverview({ from: japanMonthWindow(chart[0]!).from, to: japanMonthWindow(chart.at(-1)!).to });
    };
    let read = await readMonth(requestedMonth);
    const firstPlatform = read.platform.firstDate ? new Date(`${read.platform.firstDate}T00:00:00+09:00`).toISOString() : null;
    const first = [read.firstEntryAtUtc, firstPlatform].filter((value): value is string => value !== null).sort()[0] ?? null;
    const period = siteSalesPeriod(first, reader.today);
    const month = salesMonthOf(selectableSalesPeriod(period), monthKey(requestedMonth));
    if (monthKey(month) !== monthKey(requestedMonth) && monthKey(requestedMonth) < monthKey(salesChartMonths(current, current)[0]!)) {
      read = await readMonth(month);
    }
    const rows = salesRowsForWindow(read.entries, read.platform.entries, config.hostAgentPayoutsPaused);
    return { status: "live", page: salesOverview(rows, period, month) };
  } catch (error) {
    const failure = failed(error);
    return failure.status === "error" ? { ...failure, month: requestedMonth } : failure;
  }
}

/** ホーム's card: this month in Japan. */
export async function loadSiteHomeMonth(provider: Pick<HostProvider, "id" | "actorId" | "memberRole">, session: Pick<HostSession, "mockScenario">): Promise<HostSiteHomeMonthLoad> {
  const reader = readerFor(provider, session);
  if (!reader) return { status: "closed" };
  const month = requestedSiteSalesMonth(null, reader.today);
  try {
    const read = await reader.read(japanMonthWindow(month));
    return { status: "live", month: siteHomeMonth(read.entries, month) };
  } catch (error) {
    return failed(error);
  }
}
