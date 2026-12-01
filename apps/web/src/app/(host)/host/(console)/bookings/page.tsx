import type { Metadata } from "next";
import type { ReactElement } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { HostBookings, type HostBookingsProps } from "@/components/host/HostBookings";
import { ASSIGNMENT_LOAD_FAILED_TEXT } from "@/host/assignments";
import { HostContactLink } from "@/components/host/HostContactLink";
import { HostEmptyState } from "@/components/host/HostEmptyState";
import { HostRegisterPrompt } from "@/components/host/HostRegisterPrompt";
import { HostReloadAction } from "@/components/host/HostReload";
import { HostPageBody, PageHead } from "@/components/host/ui";
import type { BookingExperience } from "@/host/bookings";
import { hostPageContext } from "@/host/data";
import { loadAssignments, type HostAssignmentsLoad } from "@/host/assignments-server";
import { OTA_BOOKING_LOAD_FAILED_TEXT } from "@/host/ota-bookings";
import { loadOtaBookings, loadOtaHomeTodos, otaBookingsShown, type HostOtaBookingsLoad } from "@/host/ota-bookings-server";
import type { HostBooking } from "@/host/types";
import { SITE_BOOKING_LOAD_FAILED_TEXT } from "@/host/site-bookings";
import { loadSiteBookings, type HostSiteBookingsLoad } from "@/host/site-bookings-server";
import type { HostProvider } from "@/lib/host/providers";
import { config } from "@/lib/config";
import { siteTranslateRoomsEnabled, translateRoomsEnabled } from "@/lib/host/translate-rooms-server";
import { resolveCalendarContext } from "@/lib/experience/calendar-actor";
import { operatorBookingChangesEnabled } from "@/lib/experience/operator-booking-change";
import { loadStandaloneTranslationSetting } from "@/host/standalone-translation-settings-server";
import { HOST_BOOKINGS_PATH, HOST_TRANSLATE_PATH, withProvider } from "@/lib/host/routes";
import { ownerHasPublishedExperience } from "@/host/landing-server";
import { loadSiteHome } from "@/host/site-sessions-server";
import { SITE_HOME_LOAD_FAILED_TEXT } from "@/host/site-sessions";
import type { HomeTodo } from "@/host/home";

export const metadata: Metadata = { title: "予約" };

type SearchParams = Record<string, string | string[] | undefined>;

const UNAVAILABLE = {
  title: "この画面は準備中です",
  body: "予約の管理が使えるようになると、ここで予約を確認できます。いつから使えるかは、NIHO にお問い合わせください。",
};

/** This page's own address with its query, so 読み直す opens the same view (the filter, the booking) again. */
function selfHref(query: SearchParams): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const first = [value].flat()[0];
    if (first) params.set(key, first);
  }
  const text = params.toString();
  return text ? `${HOST_BOOKINGS_PATH}?${text}` : HOST_BOOKINGS_PATH;
}

/**
 * Where there is nothing to show yet. A failed read has 読み直す (the page opens again, #865; the console layout owns the sign-in
 * states, so none of these is a signed-out one); the rollout gate, which reading again would not change, has the way to ask NIHO.
 */
function BookingsUnavailable({ title = UNAVAILABLE.title, body = UNAVAILABLE.body, standaloneTranslateHref, retryHref }: { title?: string; body?: string; standaloneTranslateHref?: string; retryHref?: string }) {
  return (
    <HostPageBody>
      <PageHead title="予約" dock>
        {standaloneTranslateHref ? <Link href={standaloneTranslateHref} aria-label="通訳" className="grid size-11 place-items-center rounded-full bg-[#f2f2ef] text-action-sm  hover:bg-line">通訳</Link> : null}
      </PageHead>
      <HostEmptyState title={title} text={body} action={retryHref ? <HostReloadAction href={retryHref} primary /> : <HostContactLink />} />
    </HostPageBody>
  );
}

/**
 * Experience bookings (#285 slice 8) and optional read-only OTA bookings.
 */
type OtaRows = { bookings: readonly HostBooking[]; experiences: readonly BookingExperience[] } | null;

/** The OTA bookings (#194 PR B) the list puts beside the others, or null while they are not shown or could not be read. */
function otaRows(load: HostOtaBookingsLoad): OtaRows {
  return load.status === "live" ? { bookings: load.bookings, experiences: load.experiences } : null;
}

/** The list as it is, or with a line above it. */
function withNotice(notice: ReactElement | null, list: ReactElement): ReactElement {
  return notice ? <>{notice}{list}</> : list;
}

/** Above the list when the OTA bookings could not be read beside the others. */
function OtaBookingsFailed() {
  return (
    <p role="alert" className="mx-auto mb-3.5 max-w-5xl rounded-xl bg-danger-pale p-3 text-body  text-danger">
      {OTA_BOOKING_LOAD_FAILED_TEXT}
    </p>
  );
}

/** Above the list when the 担当 (#535) could not be read. */
function AssignmentsFailed() {
  return (
    <p role="alert" className="mx-auto mb-3.5 max-w-5xl rounded-xl bg-danger-pale p-3 text-body  text-danger">
      {ASSIGNMENT_LOAD_FAILED_TEXT}
    </p>
  );
}

/**
 * 予約 with only bookings made on reservation sites (#194 PR B), for a product operator or while Experience bookings are unavailable. Read only.
 */
function OtaOnlyBookings({ ota, providerDataId, linkProviderId, today, standaloneTranslateHref, pageNotice, upcomingTodos }: { ota: NonNullable<OtaRows>; providerDataId: string; linkProviderId: string | null; today: string; standaloneTranslateHref?: string; pageNotice?: string; upcomingTodos?: readonly HomeTodo[] }) {
  return (
    <HostBookings
      key={providerDataId}
      bookings={[]}
      experiences={[]}
      today={today}
      now={null}
      providerId={linkProviderId}
      providerDataId={providerDataId}
      supportPreview={false}
      supportHistoryEnabled={false}
      feeSummaryEnabled={false}
      translateEnabled={false}
      standaloneTranslateHref={standaloneTranslateHref}
      ota={ota}
      upcomingTodos={upcomingTodos}
      pageNotice={pageNotice}
    />
  );
}

function SiteBookings({ site, provider, linkProviderId, requested, ota, assignments, standaloneTranslateHref, ownerPublishedExperience, upcomingTodos, pageNotice, retryHref }: { site: Exclude<HostSiteBookingsLoad, { status: "closed" }>; provider: HostProvider; linkProviderId: string | null; requested: string | null; ota: OtaRows; assignments: HostAssignmentsLoad; standaloneTranslateHref?: string; ownerPublishedExperience?: boolean | null; upcomingTodos?: HostBookingsProps["upcomingTodos"]; pageNotice?: string; retryHref: string }) {
  if (site.status === "error") return <BookingsUnavailable title="予約を読み込めませんでした" body={SITE_BOOKING_LOAD_FAILED_TEXT} standaloneTranslateHref={standaloneTranslateHref} retryHref={retryHref} />;
  if (site.requestedMissing && !ota?.bookings.some((booking) => booking.id === requested?.toLowerCase())) notFound();
  return (
    // Keyed by provider: another provider's bookings start from their own list.
    <HostBookings
      key={provider.id}
      bookings={site.bookings}
      experiences={site.experiences}
      today={site.today}
      now={null}
      providerId={linkProviderId}
      providerDataId={provider.id}
      supportPreview={false}
      supportHistoryEnabled={false}
      feeSummaryEnabled={false}
      translateEnabled={provider.memberRole === "OWNER" && siteTranslateRoomsEnabled()}
      standaloneTranslateHref={standaloneTranslateHref}
      ownerPublishedExperience={ownerPublishedExperience}
      upcomingTodos={upcomingTodos}
      pageNotice={pageNotice}
      translateRequiresOpenConsole={config.hostAccountsEnabled}
      operatorBookingChangesAvailable={provider.memberRole === "OWNER" && operatorBookingChangesEnabled()}
      live={{ nextCursor: site.nextCursor, hasMore: site.hasMore, messages: site.messages, preview: site.preview, readOnly: site.readOnly, canCancel: site.canCancel }}
      ota={ota}
      assignments={assignments.status === "live" ? assignments : null}
    />
  );
}

/**
 * 予約 (#90): the list, one booking (`?booking=`; a sub screen on phones) and what the host
 * can do with it. The filter, the experience and the booking are the screen's own query: the
 * client screen reads them and moves between them without loading this page again.
 *
 * The OWNER sees bookings made on this site (#285 slice 8). The preview
 * shows synthetic Experience bookings with `?mock=site-bookings`.
 *
 * With EXPERIENCE_OTA_GUEST_DETAILS_ENABLED (#194 PR B), the bookings made on reservation sites join whichever list it is,
 * with their site's badge and a read-only detail (`?ota=` is the push's link); a product operator sees those of their
 * products only, as the whole screen. The preview shows synthetic ones with `?mock=ota-bookings`.
 */
export default async function HostBookingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const context = await hostPageContext(query);
  // The console layout shows sign-in, refresh and error states.
  if (!context) return null;
  const { provider, linkProviderId, providerNotFound } = context;
  // The first `?booking=`, as the screen reads it, or the push's `?ota=` (#194).
  const requested = [query.booking].flat()[0] || [query.ota].flat()[0] || null;
  const { mockScenario } = context.session;
  // A product operator (#194 PR B): with no provider membership, or naming one only their product grant gives.
  const calendar = (!provider || providerNotFound) && otaBookingsShown(mockScenario) ? await resolveCalendarContext(query) : null;
  if (calendar?.choice?.kind === "OPERATOR" || !provider) {
    // The OTA bookings of their products, read only.
    if (calendar?.choice?.kind !== "OPERATOR") return <HostRegisterPrompt title="予約" providerNotFound={providerNotFound} />;
    const load = await loadOtaBookings(calendar.choice.id, null, requested, mockScenario);
    if (load.status === "error") return <BookingsUnavailable title="予約を読み込めませんでした" body={OTA_BOOKING_LOAD_FAILED_TEXT} retryHref={selfHref(query)} />;
    if (load.status !== "live") return <HostRegisterPrompt title="予約" />;
    const home = await loadOtaHomeTodos(calendar.choice.id, null, mockScenario);
    return withNotice(home.failed ? <OtaBookingsFailed /> : null, <OtaOnlyBookings ota={otaRows(load)!} providerDataId={calendar.choice.id} linkProviderId={linkProviderId} today={load.today} pageNotice={providerNotFound ? "指定されたホストを開けませんでした。利用できる予約を表示しています。" : undefined} upcomingTodos={home.todos} />);
  }
  if (provider.memberRole === "EDITOR") notFound();
  const [site, otaLoad, assignments, standaloneTranslation, ownerPublishedExperience, siteHome, otaHome] = await Promise.all([
    loadSiteBookings(provider, requested, { covers: true }),
    loadOtaBookings(provider.id, provider, requested, mockScenario),
    loadAssignments(provider),
    provider.memberRole === "OWNER" && translateRoomsEnabled() ? loadStandaloneTranslationSetting(provider) : Promise.resolve(null),
    provider.memberRole === "OWNER" ? ownerHasPublishedExperience(provider) : Promise.resolve(null),
    loadSiteHome(provider),
    loadOtaHomeTodos(provider.id, provider, mockScenario),
  ]);
  const ota = otaRows(otaLoad);
  const otaFailed = otaLoad.status === "error" || otaHome.failed ? <OtaBookingsFailed /> : null;
  // 担当 (#535): a failed read leaves the bookings as they are, with a line above them.
  const homeFailed = siteHome.status === "error" ? <p role="alert" className="mx-auto mb-3.5 max-w-5xl rounded-xl bg-danger-pale p-3 text-body  text-danger">{SITE_HOME_LOAD_FAILED_TEXT}</p> : null;
  const notice = assignments.status === "error" || otaFailed || homeFailed
    ? <>{assignments.status === "error" ? <AssignmentsFailed /> : null}{otaFailed}{homeFailed}</>
    : null;
  const standaloneTranslateHref = standaloneTranslation?.status === "live" && standaloneTranslation.enabled ? withProvider(HOST_TRANSLATE_PATH, linkProviderId) : undefined;
  const pageNotice = providerNotFound ? "指定されたホストを開けませんでした。利用できる予約を表示しています。" : undefined;
  const upcomingTodos = [...(siteHome.status === "live" ? siteHome.todos : []), ...otaHome.todos];
  if (site.status === "live") return withNotice(notice, <SiteBookings site={site} provider={provider} linkProviderId={linkProviderId} requested={requested} ota={ota} assignments={assignments} standaloneTranslateHref={standaloneTranslateHref} ownerPublishedExperience={ownerPublishedExperience} upcomingTodos={upcomingTodos} pageNotice={pageNotice} retryHref={selfHref(query)} />);
  if (site.status === "closed" && ota && otaLoad.status === "live") return withNotice(notice, <OtaOnlyBookings ota={ota} providerDataId={provider.id} linkProviderId={linkProviderId} today={otaLoad.today} standaloneTranslateHref={standaloneTranslateHref} pageNotice={pageNotice} upcomingTodos={upcomingTodos} />);
  if (site.status === "error") return <BookingsUnavailable title="予約を読み込めませんでした" body={SITE_BOOKING_LOAD_FAILED_TEXT} standaloneTranslateHref={standaloneTranslateHref} retryHref={selfHref(query)} />;
  return withNotice(otaFailed, <BookingsUnavailable standaloneTranslateHref={standaloneTranslateHref} />);
}
