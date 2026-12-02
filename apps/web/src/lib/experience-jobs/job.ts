import "server-only";
import type { Pool } from "pg";
import { retrievePlatformCheckout } from "@niho-experience/experience-payments";
import { AdminSessions, AgentPayoutRepository, BookingCancellations, ExperienceConnectAccounts, ExperienceSupportRepository, ExternalReservationGuests, GroupInquiryRepository, GuestBookingAccess, GuestBookingRepository, GuestMailOutbox, GuestMeetingGuideRepository, GuestQuestionRepository, GuestQuestionTranslations, GuestReviewRepository, HostAccounts, HostInvitations, HostMailOutbox, HostTeamInvitations, HostNotificationAddresses, HostNotificationOutbox, OfficeNotices, ProviderMediaCleanupRepository, TravelerMetricsRepository, isHostEmail } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { stripeRefundSubmitter, type RefundSendDeps } from "@/lib/experience/booking-refunds";
import { experiencePool } from "@/lib/experience/store-server";
import type { SettlementReconciliationDeps } from "@/lib/experience/settlement-reconciliation";
import { experiencePublicMediaStorage, type ExperiencePublicMediaStorage } from "@/lib/experience/public-media-storage";
import { verifyGoogleServiceIdentity, type GoogleServiceTokenVerifier } from "@/lib/google-service-identity";
import { hostNotificationAllowed } from "@/lib/host/push/outbox";
import { smtpMailer, type Mailer } from "@/lib/mail/transport";
import { anthropicTranslator, type Translator } from "@/lib/translation/anthropic";
import { EXPERIENCE_JOB_LIMITS, experienceJobActivity, runExperienceJobs, type ExperienceJobCounts, type ExperienceJobDeps } from "./drain";

export interface ExperienceJobSettings {
  readonly enabled: boolean;
  readonly audience: string;
  readonly serviceAccountEmail: string;
}

export interface ExperienceJobDependencies {
  readonly settings?: ExperienceJobSettings;
  readonly verifier?: GoogleServiceTokenVerifier;
  readonly pool?: () => Pool | null;
  readonly mailer?: () => Mailer | null;
  /** The Claude API for the guests' Japanese; null while translation is off. */
  readonly translator?: () => Translator | null;
  /**
   * Whether booking on this site is on (#285 slice 6): the booking page's links go into the emails, and refunds
   * Stripe never accepted are sent again (#285 slice 7b), only then.
   */
  readonly bookingPages?: boolean;
  /** Stripe with the platform key for sending refunds again; null without the key. */
  readonly refundSubmitter?: () => RefundSendDeps["submit"];
  /** Whether hosts get emails (#194, EXPERIENCE_HOST_MAIL_ENABLED): their address confirmations and booking emails. */
  readonly hostMail?: boolean;
  /** Whether hosts sign in with Experience accounts (ADR 0003, EXPERIENCE_HOST_ACCOUNTS_ENABLED): their sign-in links. */
  readonly hostAccounts?: boolean;
  /** Whether hosts sign in with their NIHO account (Epic #591, EXPERIENCE_HOST_NIHO_LOGIN_ENABLED): the invitation emails. */
  readonly hostNihoLogin?: boolean;
  /** Whether provider OWNERs invite team members (#636, EXPERIENCE_HOST_TEAM_INVITATIONS_ENABLED): the invitation emails. */
  readonly hostTeamInvitations?: boolean;
  /** Whether hosts register their own payout account (#710, EXPERIENCE_HOST_CONNECT_ONBOARDING_ENABLED): its "more information" emails. */
  readonly hostConnectOnboarding?: boolean;
  /** 代理受領の送金 (#725): overrides EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED (tests). */
  readonly hostAgentPayouts?: boolean;
  /** Whether 団体・個別の相談 is on (#532, EXPERIENCE_GROUP_INQUIRY_ENABLED): its two emails. */
  readonly groupInquiry?: boolean;
  /** Whether /admin signs in with Google (ADR 0003, EXPERIENCE_ADMIN_GOOGLE_LOGIN_ENABLED): its ended sessions. */
  readonly adminGoogleLogin?: boolean;
  readonly settlementReconciliation?: (pool: Pool) => SettlementReconciliationDeps | null;
  readonly mediaStorage?: () => ExperiencePublicMediaStorage | null;
  readonly run?: (deps: ExperienceJobDeps) => Promise<ExperienceJobCounts>;
}

const STORE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,255}$/;

/** Optional private product-to-provider destinations. Invalid configuration fails closed without exposing its value. */
function managedProviderMailRecipients(raw: string | undefined): ReadonlyMap<string, string> {
  if (!raw?.trim()) return new Map();
  let decoded: unknown;
  try { decoded = JSON.parse(raw); } catch { throw new Error("Invalid managed provider mail recipient configuration."); }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new Error("Invalid managed provider mail recipient configuration.");
  const entries = Object.entries(decoded as Record<string, unknown>);
  if (entries.length > 500) throw new Error("Invalid managed provider mail recipient configuration.");
  const result = new Map<string, string>();
  for (const [productId, recipient] of entries) {
    if (!STORE_IDENTIFIER.test(productId) || typeof recipient !== "string" || recipient !== recipient.trim()
      || recipient !== recipient.toLowerCase() || !isHostEmail(recipient)
      || !/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(recipient)) {
      throw new Error("Invalid managed provider mail recipient configuration.");
    }
    result.set(productId, recipient);
  }
  return result;
}

/** JSON for an internal route: never cached, sniffed or indexed. */
function internalServiceJson(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

/**
 * POST /internal/experience-jobs/v1/drain (#285 slice 5): Cloud Scheduler runs the mail job with its own
 * service account's Google ID token. 404 while guest mail is off, 401 for any other caller, 503 when
 * Google's keys, the experience DB or the SMTP credentials are not there. The answer and the one log
 * line are counts only; a run in which a step failed answers 503 with the same counts.
 */
export async function experienceJobsDrainResponse(request: Pick<Request, "headers">, dependencies: ExperienceJobDependencies = {}): Promise<Response> {
  const settings = dependencies.settings ?? {
    enabled: config.guestMailEnabled,
    audience: config.experienceJobsAudience,
    serviceAccountEmail: config.experienceJobsServiceAccountEmail,
  };
  if (!settings.enabled) return internalServiceJson({ error: "not_found" }, 404);
  const identity = await verifyGoogleServiceIdentity(request, settings, dependencies.verifier);
  if (!identity.ok) {
    return identity.kind === "outage"
      ? internalServiceJson({ error: "identity_verification_unavailable" }, 503)
      : internalServiceJson({ error: "invalid_identity" }, 401);
  }
  const pool = (dependencies.pool ?? experiencePool)();
  if (!pool) return internalServiceJson({ error: "unavailable" }, 503);
  const mailer = (dependencies.mailer ?? smtpMailer)();
  if (!mailer) return internalServiceJson({ error: "unavailable" }, 503);
  const errors: Record<string, string> = {};
  const outbox = new GuestMailOutbox(pool);
  const guestBooking = dependencies.bookingPages ?? config.guestBookingEnabled;
  const mediaStorage = (dependencies.mediaStorage ?? experiencePublicMediaStorage)();
  const guidePhotos = guestBooking ? mediaStorage : null;
  const submit = guestBooking ? (dependencies.refundSubmitter ?? stripeRefundSubmitter)() : null;
  try {
    let providerMailRecipients: ReadonlyMap<string, string> | undefined;
    try {
      providerMailRecipients = managedProviderMailRecipients(process.env.EXPERIENCE_MANAGED_PROVIDER_MAIL_RECIPIENTS);
    } catch {
      // Hold provider mail for the corrected configuration and keep unrelated mail running.
      console.error("[experience-jobs] invalid managed provider mail recipient configuration");
    }
    const officeRecipient = config.guestMailReplyTo?.address;
    if (!officeRecipient) return internalServiceJson({ error: "unavailable" }, 503);
    const counts = await (dependencies.run ?? runExperienceJobs)({
      questions: new GuestQuestionRepository(pool),
      confirmations: outbox,
      notices: outbox,
      managedBookingMail: {
        outbox,
        retrieveCheckout: (input) => retrievePlatformCheckout({
          ...input,
          platformStripeKey: process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY?.trim() || undefined,
        }),
        officeRecipient,
        providerRecipient: providerMailRecipients
          ? (productId) => providerMailRecipients?.get(productId) ?? null
          : undefined,
      },
      bookingLinks: outbox,
      reviewInvitations: config.guestReviewsEnabled && config.hostAttendanceEnabled
        ? { outbox, reviews: new GuestReviewRepository(pool) }
        : undefined,
      meetingGuides: guestBooking && guidePhotos ? {
        outbox,
        photos: { read: (assetId) => guidePhotos.read(`experience-products/${assetId}.jpg`) },
      } : undefined,
      meetingGuideSnapshots: new GuestMeetingGuideRepository(pool),
      // The page needs both flags; this job runs only with guest mail on, so booking on this site decides.
      access: guestBooking ? new GuestBookingAccess(pool) : null,
      refunds: submit ? { cancellations: new BookingCancellations(pool), submit } : null,
      guests: new GuestBookingRepository(pool),
      otaGuests: new ExternalReservationGuests(pool),
      hostMail: (dependencies.hostMail ?? config.hostMailEnabled) ? { outbox: new HostMailOutbox(pool), summaries: new HostNotificationOutbox(pool), allowed: (providerId, kind) => hostNotificationAllowed(providerId, kind) } : null,
      hostPayoutAccountMails: dependencies.hostConnectOnboarding ?? config.hostConnectOnboardingEnabled,
      hostAgentPayoutMails: dependencies.hostAgentPayouts ?? config.hostAgentPayoutsEnabled,
      agentPayouts: (dependencies.hostAgentPayouts ?? config.hostAgentPayoutsEnabled) && process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY?.trim()
        ? { repository: new AgentPayoutRepository(pool), connectAccounts: new ExperienceConnectAccounts(pool), platformStripeKey: process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY, paused: config.hostAgentPayoutsPaused }
        : undefined,
      hostAddresses: new HostNotificationAddresses(pool),
      groupInquiries: (dependencies.groupInquiry ?? config.groupInquiryEnabled) ? { mails: new GroupInquiryRepository(pool), officeRecipient } : null,
      officeNotices: { notices: new OfficeNotices(pool), officeRecipient },
      hostLogins: (dependencies.hostAccounts ?? config.hostAccountsEnabled) ? new HostAccounts(pool) : null,
      hostInvitations: (dependencies.hostNihoLogin ?? (config.hostNihoLoginEnabled && config.hostAccountsEnabled)) ? new HostInvitations(pool) : null,
      hostTeamInvitations: (dependencies.hostTeamInvitations ?? config.hostTeamInvitationsEnabled) ? new HostTeamInvitations(pool) : null,
      adminSessions: (dependencies.adminGoogleLogin ?? config.adminGoogleLoginEnabled) ? new AdminSessions(pool) : null,
      providerMediaCleanup: mediaStorage ? {
        repository: new ProviderMediaCleanupRepository(pool),
        storage: mediaStorage,
      } : null,
      // 分析の数え始め (#945): whatever the flag, so raw counts kept while it was on are still folded and deleted.
      travelerMetrics: new TravelerMetricsRepository(pool),
      translations: new GuestQuestionTranslations(pool),
      translator: (dependencies.translator ?? (() => anthropicTranslator({ timeoutMs: EXPERIENCE_JOB_LIMITS.translationTimeoutMs })))(),
      mailer,
      siteUrl: config.siteUrl,
      now: () => new Date(),
      settlementReconciliation: (dependencies.settlementReconciliation ?? ((database) => {
        const key = process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY;
        return guestBooking && key?.trim()
          ? { repository: new ExperienceSupportRepository(database), platformStripeKey: key }
          : null;
      }))(pool) ?? undefined,
      onStepError: (step, errorName) => {
        errors[step] = errorName;
      },
    });
    const { failed, active } = experienceJobActivity(counts);
    if (failed) console.error(`[experience-jobs] drain ${JSON.stringify({ ...counts, errors })}`);
    else if (active) console.info(`[experience-jobs] drain ${JSON.stringify(counts)}`);
    return internalServiceJson(counts, failed ? 503 : 200);
  } catch (error) {
    // Only an unexpected failure outside the steps; the error's name only.
    console.error(`[experience-jobs] drain failed: ${error instanceof Error ? error.name : "unknown error"}`);
    return internalServiceJson({ error: "unavailable" }, 503);
  } finally {
    mailer.close();
  }
}
