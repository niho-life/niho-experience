import "server-only";
import { BOOKING_ACCESS_LIMITS, GUEST_REVIEW_LIMITS, HOST_ACCOUNT_LIMITS, StoreConflictError, StoreNotFoundError, type AdminSessions, type BookingCancellations, type BookingRecord, type ExternalReservationGuests, type GuestBookingAccess, type GuestBookingRepository, type GuestMailOutbox, type GuestMeetingGuideRepository, type GuestQuestionRepository, type GuestQuestionTranslations, type GroupInquiryRepository, type GuestReviewRepository, type HostAccounts, type HostInvitations, type HostTeamInvitations, type HostMailOutbox, type HostNotificationAddresses, type HostNotificationOutbox, type OfficeNotices, type TravelerMetricAggregation, type TravelerMetricsRepository } from "@niho-experience/experience-store";
import type { RetrievedPlatformCheckout } from "@niho-experience/experience-payments";
import { sendRefunds, type RefundSendDeps } from "@/lib/experience/booking-refunds";
import { cleanupProviderMedia, type ProviderMediaCleanupCounts, type ProviderMediaCleanupDeps } from "@/lib/experience/provider-media-cleanup";
import { officeNoticeEmail } from "@/lib/mail/office-notice-templates";
import { groupInquiryReceiptEmail, groupInquiryStaffEmail } from "@/lib/mail/group-inquiry-templates";
import { hostPushEventFromOutbox } from "@/lib/host/push/outbox";
import type { HostPushKind } from "@/lib/host/push/payload";
import { hostAddressConfirmationEmail, hostAgentPayoutAccountEmail, hostBookingEmail, hostPayoutAccountEmail, hostInvitationEmail, hostLoginLinkEmail, hostNotificationEmail, hostTeamInvitationEmail } from "@/lib/mail/host-templates";
import { bookingConfirmationEmail, bookingLinkEmail, bookingMeetingGuideEmail, bookingMessageEmail, bookingNoticeEmail, managedGuestBookingEmail, managedOperationsBookingEmail, questionReplyEmail, reviewInvitationEmail, supportBookingMessageEmail } from "@/lib/mail/templates";
import type { Mailer } from "@/lib/mail/transport";
import type { Translator } from "@/lib/translation/anthropic";
import { guestMessageToJapanese } from "@/lib/translation/prompts";
import { runAgentPayouts, type AgentPayoutCounts, type AgentPayoutsDeps } from "@/lib/experience/agent-payouts";
import { runSettlementReconciliation, type SettlementReconciliationCounts, type SettlementReconciliationDeps } from "@/lib/experience/settlement-reconciliation";

/**
 * One run of the experience mail job (#285 slices 5-7, docs/guest-booking.md, docs/guest-questions.md), every
 * minute from Cloud Scheduler: host replies to guest questions and host messages about bookings (#285 slice 6b), booking confirmations, the notices of
 * cancellations and refunds, the links "Find your booking" asked for, the refunds Stripe has not accepted (sent again,
 * #285 slice 7b), the Japanese of what guests wrote to hosts, then the erasure of guest data and questions a
 * year on (the guests of OTA bookings too, #194) and the removal of booking page links and sessions that ended. Hosts get their emails here too
 * (#194): the link that confirms a new address, and the emails about new, cancelled and moved bookings, then the addresses of those
 * whose access ended are deleted. Each step is bounded and independent:
 * one that fails is reported and the next still runs. Counts only leave this module: never an address, a name,
 * a token or a message.
 */
export const EXPERIENCE_JOB_LIMITS = {
  /**
   * Emails a step sends in one run. Each is claimed just before it is sent, so its lease covers one send
   * (the SMTP timeouts are far shorter) and no email waits behind others while its lease runs out.
   */
  replies: 20,
  replyLeaseSeconds: 120,
  replyLinkTtlDays: 14,
  confirmations: 20,
  confirmationLeaseSeconds: 120,
  /** 取消と返金 (#285 slice 7): cancellation, refund and declined-request emails a run sends, as the confirmations. */
  notices: 20,
  noticeLeaseSeconds: 120,
  /** "Find your booking" (#285 slice 6): link emails a run sends, one claimed at a time like the confirmations. */
  bookingLinks: 20,
  bookingLinkLeaseSeconds: 120,
  reviewInvitations: 20,
  reviewInvitationLeaseSeconds: 120,
  meetingGuides: 20,
  meetingGuideLeaseSeconds: 120,
  /**
   * 返金の自動再送 (#285 slice 7b): refunds Stripe has not accepted that a run sends again, one claimed at a time. A
   * refund waits refundGraceSeconds after it was asked for, so the request's own send goes first. The lease is the
   * store's for support's 「もう一度送る」 too (BOOKING_CANCELLATION_LIMITS.refundSendLeaseSeconds: a test keeps them equal).
   */
  refunds: 10,
  refundGraceSeconds: 120,
  refundLeaseSeconds: 120,
  /** Ended booking page grants and sessions removed per run (each kind). */
  accessPurgedPerStep: 500,
  /** A step starts no new email after this long, so a run ends well within the minute before the next one. */
  sendBudgetMs: 40_000,
  /** Owner decision 2026-10-31 (#285): guest data and questions are kept for one year. */
  retentionDays: 365,
  erasedPerStep: 200,
  /** Guest messages translated per run, one claim at a time, within the run's translation budget. */
  translations: 10,
  translationLeaseSeconds: 120,
  /** One Claude API call; the job tries a failed message again later. */
  translationTimeoutMs: 30_000,
  /** No new translation starts after this much of the run, so a slow API cannot hold the job. */
  translationBudgetMs: 60_000,
  /** ホストへのメール (#194): booking emails and address confirmations a run sends, one claimed at a time as the guests'. */
  hostMails: 20,
  managedMails: 30,
  hostAddressConfirmations: 10,
  /** #710: "the payout account needs more information", one per account and need. */
  hostPayoutAccountMails: 10,
  hostAgentPayoutMails: 10,
  hostMailLeaseSeconds: 120,
  /** People whose access ended, their addresses deleted per run. */
  hostAddressesPurgedPerStep: 200,
  /** Revoked, unselected provider identity images physically removed per run. */
  providerMediaCleanup: 20,
  /** 団体・個別の相談 (#532): the office's notices and the senders' receipts a run sends, one claimed at a time. */
  groupInquiryMails: 20,
  groupInquiryMailLeaseSeconds: 120,
  officeNotices: 20,
  officeNoticeLeaseSeconds: 120,
  /** ホストのアカウント (ADR 0003): sign-in link emails a run sends (first, as the host is waiting for one). */
  hostLoginLinks: 20,
  /** ホストの招待リンク (#596): invitation emails a run sends (right after the sign-in links: the host is waiting for them too). */
  hostInvitations: 20,
  hostTeamInvitations: 20,
  /** Team invitations that ran out and are closed in one run (their addresses are cleared). */
  hostTeamInvitationsClose: 100,
  /** Old sign-in requests and ended host sessions deleted per run (each kind). */
  hostAccountsPurgedPerStep: 500,
  /** Admin のログイン (ADR 0003): ended admin sessions deleted per run. */
  adminSessionsPurgedPerStep: 500,
} as const;

export interface QuestionReplyCounts {
  readonly claimed: number;
  readonly sent: number;
  readonly retried: number;
  readonly failed: number;
}

export interface BookingConfirmationCounts {
  readonly claimed: number;
  readonly sent: number;
  /** Nothing to send: the guest's details were erased or the booking is no longer confirmed. */
  readonly skipped: number;
  readonly retried: number;
  readonly failed: number;
  /** A last attempt whose lease ran out without a report, closed unsent. */
  readonly abandoned: number;
}

export interface TranslationCounts {
  readonly claimed: number;
  readonly translated: number;
  readonly retried: number;
  /** Given up after the last attempt: the host reads the guest's English. */
  readonly failed: number;
  /** Closed without a call: written in Japanese, already translated, or erased. */
  readonly closed: number;
  /** A last attempt whose lease ran out without a report, closed untranslated. */
  readonly abandoned: number;
}

/** The links "Find your booking" asked for: as the confirmations. */
export type BookingLinkCounts = BookingConfirmationCounts;
/**
 * The hosts' emails about bookings and their address confirmations (#194): as the confirmations. Skipped: nothing to send
 * (no address, no longer the booking's person, turned off in 設定 › 通知, a day old, a request no longer open).
 */
export type HostMailCounts = BookingConfirmationCounts;
/** The notices of a cancellation, a refund done or a declined request: as the confirmations. */
export type BookingNoticeCounts = BookingConfirmationCounts;

/** The refunds Stripe had not accepted, sent again (#285 slice 7b). Counts only: no refund, booking or guest. */
export interface RefundResendCounts {
  readonly claimed: number;
  /** Stripe accepted it (pending, or already done). */
  readonly sent: number;
  /** Stripe refused it for good: the refund failed and shows to support. */
  readonly failed: number;
  /** Stripe could not be reached (or its answer not recorded): the step stops, and the refund is tried again later, up to a limit. */
  readonly retried: number;
}

/**
 * A step that is turned off: translation (EXPERIENCE_TRANSLATION_ENABLED; guest messages wait untranslated) or the
 * guest's booking page (EXPERIENCE_GUEST_BOOKING_ENABLED; link emails wait, confirmations go without the link), or the
 * resending of refunds (that flag, and the Stripe key; the refunds wait for the same command or support).
 */
export interface StepOff {
  readonly off: true;
}

export interface PurgeCounts {
  readonly purged: number;
}

export interface ErasureCounts {
  readonly erased: number;
}

/**
 * The sign-in links of Experience host accounts (ADR 0003). Claimed: a pending request the store was asked to mint a
 * link for; skipped: one that could no longer be sent (expired, account suspended or signed out everywhere since).
 * Failed: an email that did not go; its link was minted once and is not sent again (the host asks for a new one).
 */
export interface HostLoginLinkCounts {
  readonly claimed: number;
  readonly sent: number;
  readonly skipped: number;
  readonly failed: number;
}

/**
 * The invitation links ops made for host accounts (Epic #591, #596). Claimed: a pending invitation the store was asked to
 * mint a link for; skipped: one that could no longer be sent (replaced, used, expired, the account suspended or bound
 * meanwhile). Failed: an email that did not go; its link was minted once and is not sent again (ops invites again).
 */
export type HostInvitationCounts = HostLoginLinkCounts;

/**
 * The invitations a provider's OWNER made for the team (#636). As the host invitations, and `closed`: the open invitations that
 * ran out and were closed (their addresses cleared) at the start of the step.
 */
export type HostTeamInvitationCounts = HostLoginLinkCounts & { readonly closed: number };

/**
 * 団体・個別の相談 (#532): the office's notices and the receipts to the people who wrote. Claimed: an email the store
 * handed over; retried: put back for 2, 4, 8 or 16 minutes; failed: the server refused it for good or the attempts ran
 * out (the Admin list shows a notice that did not go). Counts only: never an address, a name or a word of the inquiry.
 */
export interface GroupInquiryMailCounts {
  readonly claimed: number;
  readonly sent: number;
  readonly retried: number;
  readonly failed: number;
}

/** 事務局への知らせ (#711): counts only, never a name. */
export type OfficeNoticeCounts = GroupInquiryMailCounts;

/** A step that threw: what it did before is not reported, and the next step still runs. */
export interface FailedStep {
  readonly error: "unavailable";
}

export interface ExperienceJobCounts {
  readonly questionReplies: QuestionReplyCounts | FailedStep;
  readonly bookingConfirmations: BookingConfirmationCounts | FailedStep;
  readonly bookingNotices: BookingNoticeCounts | FailedStep;
  readonly managedBookingMails?: BookingConfirmationCounts | FailedStep;
  readonly reviewInvitations?: BookingConfirmationCounts | FailedStep;
  readonly meetingGuides?: BookingConfirmationCounts | StepOff | FailedStep;
  readonly meetingGuideSnapshotPurge?: PurgeCounts | StepOff | FailedStep;
  readonly bookingLinks: BookingLinkCounts | StepOff | FailedStep;
  readonly bookingRefunds: RefundResendCounts | StepOff | FailedStep;
  readonly guestTranslations: TranslationCounts | StepOff | FailedStep;
  readonly guestErasure: ErasureCounts | FailedStep;
  /** The guest details OTA readers sent (#194), a year after the experience as this site's guests. */
  readonly otaGuestErasure: ErasureCounts | FailedStep;
  readonly questionErasure: ErasureCounts | FailedStep;
  readonly bookingAccessPurge: PurgeCounts | StepOff | FailedStep;
  /** ホストへのメール (#194): off while EXPERIENCE_HOST_MAIL_ENABLED is (the rows wait; the pushes are unaffected). */
  readonly hostAddressConfirmations: HostMailCounts | StepOff | FailedStep;
  readonly hostBookingMails: HostMailCounts | StepOff | FailedStep;
  /** Only while the host mail is on and the payout accounts can be registered (EXPERIENCE_HOST_CONNECT_ONBOARDING_ENABLED, #710). */
  readonly hostPayoutAccountMails?: HostMailCounts | FailedStep;
  /** Only with the agent payout flag (EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED, #725): the "payout waits for an account" emails. */
  readonly hostAgentPayoutMails?: HostMailCounts | FailedStep;
  /** The addresses of hosts with no membership or grant left (#194), deleted whatever the flag. */
  readonly hostAddressPurge: PurgeCounts | FailedStep;
  /** Off when public media storage is not configured; claims remain unfinished in that case. */
  readonly providerMediaCleanup: ProviderMediaCleanupCounts | StepOff | FailedStep;
  readonly settlementReconciliation?: SettlementReconciliationCounts | StepOff | FailedStep;
  /** 代理受領の送金 (#725): present only with EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED. */
  readonly agentPayouts?: AgentPayoutCounts | StepOff | FailedStep;
  /** Only with Experience host accounts (EXPERIENCE_HOST_ACCOUNTS_ENABLED): their sign-in links, then the purge. */
  readonly hostLoginLinks?: HostLoginLinkCounts | FailedStep;
  /**
   * 分析の数え始め (#945): the finished Japan days of the traveler counts folded into daily counts, their raw rows deleted, and the
   * daily counts past two years deleted. Present whenever the DB is (whatever EXPERIENCE_TRAVELER_METRICS_ENABLED says), so raw
   * rows kept while it was on still go within two days.
   */
  readonly travelerMetrics?: TravelerMetricAggregation | FailedStep;
  /** Only with the NIHO account login (EXPERIENCE_HOST_NIHO_LOGIN_ENABLED, #596): the invitation emails. */
  readonly hostInvitations?: HostLoginLinkCounts | FailedStep;
  /** Only with the team invitations (EXPERIENCE_HOST_TEAM_INVITATIONS_ENABLED, #636): the invitation emails. */
  readonly hostTeamInvitations?: HostTeamInvitationCounts | FailedStep;
  /** Only with 団体・個別の相談 (EXPERIENCE_GROUP_INQUIRY_ENABLED, #532). */
  readonly groupInquiryMails?: GroupInquiryMailCounts | FailedStep;
  readonly officeNotices?: OfficeNoticeCounts | FailedStep;
  readonly hostAccountPurge?: PurgeCounts | FailedStep;
  /** Only with the Admin's Google login (EXPERIENCE_ADMIN_GOOGLE_LOGIN_ENABLED): ended admin sessions. */
  readonly adminSessionPurge?: PurgeCounts | FailedStep;
}

export interface ExperienceJobDeps {
  readonly questions: Pick<GuestQuestionRepository, "claimReplyDeliveries" | "recordReplyDelivery" | "eraseInactiveThreads">;
  readonly confirmations: Pick<GuestMailOutbox, "claimBookingConfirmations" | "completeBookingConfirmation" | "retryBookingConfirmation">;
  readonly bookingLinks: Pick<GuestMailOutbox, "claimBookingLinks" | "completeBookingLink" | "retryBookingLink">;
  readonly notices: Pick<GuestMailOutbox, "claimBookingNotices" | "completeBookingNotice" | "retryBookingNotice">;
  /** MANAGED_20 guest/office/provider mail, including a fresh Stripe read for payment links. */
  readonly managedBookingMail?: {
    readonly outbox: Pick<GuestMailOutbox,
      "claimManagedGuestMails" | "completeManagedGuestMail" | "retryManagedGuestMail" | "managedGuestMailStillSendable"
      | "claimManagedOperationsMails" | "completeManagedOperationsMail" | "retryManagedOperationsMail">;
    readonly retrieveCheckout: (input: {
      readonly booking: Readonly<Pick<BookingRecord, "publicBookingId" | "sellerSnapshot">>;
      readonly checkoutSessionId: string;
    }) => Promise<RetrievedPlatformCheckout>;
    readonly officeRecipient: string;
    readonly providerRecipient?: (productId: string) => string | null;
  };
  /** Present only when reviews and attendance are enabled. */
  readonly reviewInvitations?: {
    readonly outbox: Pick<GuestMailOutbox, "claimReviewInvitations" | "completeReviewInvitation" | "retryReviewInvitation">;
    readonly reviews: Pick<GuestReviewRepository, "issueInvitation">;
  };
  readonly meetingGuides?: {
    readonly outbox: Pick<GuestMailOutbox, "claimMeetingGuideDayBefore" | "completeMeetingGuideDayBefore" | "retryMeetingGuideDayBefore">;
    readonly photos: { read(assetId: string): Promise<Uint8Array> };
  };
  readonly meetingGuideSnapshots?: Pick<GuestMeetingGuideRepository, "purgeEndedSnapshots">;
  /**
   * The guest's booking page (#285 slice 6), or null while it is off: each email that links to it gets a fresh
   * one-time grant from here, built into the link's URL fragment.
   */
  readonly access: Pick<GuestBookingAccess, "issueBookingAccessGrant" | "purgeExpiredAccess"> | null;
  /**
   * The store and Stripe (the platform key) for the refunds a cancellation asked for that Stripe never accepted
   * (#285 slice 7b), or null while booking on this site is off or the key is missing.
   */
  readonly refunds: { readonly cancellations: Pick<BookingCancellations, "claimRefundsToSend" | "recordRefundSubmission">; readonly submit: NonNullable<RefundSendDeps["submit"]> } | null;
  readonly guests: Pick<GuestBookingRepository, "eraseGuestData">;
  /** OTA bookings' guest details (#194). Erased whatever their flag: what was kept while it was on still goes. */
  readonly otaGuests: Pick<ExternalReservationGuests, "eraseGuestDetails">;
  readonly translations: Pick<GuestQuestionTranslations, "claimTranslations" | "recordTranslation" | "retryTranslation">;
  /** The Claude API, or null while translation is off. */
  readonly translator: Translator | null;
  /**
   * ホストへのメール (#194), or null while EXPERIENCE_HOST_MAIL_ENABLED is off. `allowed` is 設定 › 通知 (#109) as the push job
   * reads it: the kinds that cannot be stopped always come.
   */
  readonly hostMail: {
    readonly outbox: Pick<HostMailOutbox, "claimBookingMails" | "completeBookingMail" | "retryBookingMail" | "claimAddressConfirmations" | "issueAddressConfirmationToken" | "completeAddressConfirmation" | "retryAddressConfirmation">
      & Partial<Pick<HostMailOutbox, "claimPayoutAccountMails" | "completePayoutAccountMail" | "retryPayoutAccountMail" | "claimAgentPayoutMails" | "completeAgentPayoutMail" | "retryAgentPayoutMail">>;
    readonly allowed: (providerId: string, kind: HostPushKind) => Promise<boolean>;
    readonly summaries?: Pick<HostNotificationOutbox, "enqueueDueDayBeforeSummaries">;
  } | null;
  /**
   * The payout-account emails (#710) are claimed only while EXPERIENCE_HOST_CONNECT_ONBOARDING_ENABLED is on, so code deployed
   * before migration 0095 never reads its tables.
   */
  readonly hostPayoutAccountMails?: boolean;
  /** The "payout waits for an account" emails (#725), claimed only while EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED is on (migration 0097 first). */
  readonly hostAgentPayoutMails?: boolean;
  /** Deletes the addresses of hosts whose access ended (#194), whatever the flag: what was kept while it was on still goes. */
  readonly hostAddresses: Pick<HostNotificationAddresses, "purge">;
  /** Present only when public media storage is configured. */
  readonly providerMediaCleanup?: ProviderMediaCleanupDeps | null;
  /** 分析の数え始め (#945): folds the raw traveler counts of finished days, see `ExperienceJobCounts.travelerMetrics`. */
  readonly travelerMetrics?: Pick<TravelerMetricsRepository, "aggregate"> | null;
  readonly mailer: Mailer;
  /** SITE_URL: the origin of every link in the emails. */
  readonly siteUrl: string;
  readonly now: () => Date;
  /** Actual Stripe fee/refund reconciliation and durable NIHO compensation transfers. */
  readonly settlementReconciliation?: SettlementReconciliationDeps;
  /** 代理受領の送金 (#725): present only while EXPERIENCE_HOST_AGENT_PAYOUTS_ENABLED is on. */
  readonly agentPayouts?: AgentPayoutsDeps;
  /**
   * Experience host accounts (ADR 0003), present only while EXPERIENCE_HOST_ACCOUNTS_ENABLED is on: the sign-in links to
   * send and the old requests and ended sessions to delete.
   */
  readonly hostLogins?: Pick<HostAccounts, "listPendingLoginRequests" | "issueLoginLink" | "purgeExpired"> | null;
  /** The NIHO account login (Epic #591, #596), present only while EXPERIENCE_HOST_NIHO_LOGIN_ENABLED is on: the invitation emails to send. */
  readonly hostInvitations?: Pick<HostInvitations, "listPendingInvitations" | "issueInvitationLink"> | null;
  /** The team invitations (#636), present only while EXPERIENCE_HOST_TEAM_INVITATIONS_ENABLED is on: the invitation emails to send. */
  readonly hostTeamInvitations?: Pick<HostTeamInvitations, "listPending" | "issueLink" | "closeExpired"> | null;
  /**
   * 団体・個別の相談 (#532), present only while EXPERIENCE_GROUP_INQUIRY_ENABLED is on. `officeRecipient` is the office's
   * own address (the one the guests' replies reach), where each inquiry's notice goes.
   */
  /** 事務局への知らせ (#711): the first page and first bookings of a host, to the same office mailbox. */
  readonly officeNotices?: { readonly notices: Pick<OfficeNotices, "claimNotices" | "recordNotice">; readonly officeRecipient: string } | null;
  readonly groupInquiries?: { readonly mails: Pick<GroupInquiryRepository, "claimMails" | "recordMail">; readonly officeRecipient: string } | null;
  /** The Admin's Google login (ADR 0003), present only while EXPERIENCE_ADMIN_GOOGLE_LOGIN_ENABLED is on: ended sessions to delete. */
  readonly adminSessions?: Pick<AdminSessions, "purgeExpired"> | null;
  /** Called once per failed step with the error's class name only (a database message can quote row values). */
  readonly onStepError?: (step: keyof ExperienceJobCounts, errorName: string) => void;
}

export const isFailedStep = (value: object): value is FailedStep => "error" in value;

async function step<K extends keyof ExperienceJobCounts>(
  deps: ExperienceJobDeps,
  name: K,
  work: () => Promise<Exclude<ExperienceJobCounts[K], FailedStep>>,
): Promise<ExperienceJobCounts[K]> {
  try {
    // The counts union grew past what the compiler can relate to K; the signature keeps the two sides matched.
    return await work() as unknown as ExperienceJobCounts[K];
  } catch (error) {
    deps.onStepError?.(name, error instanceof Error ? error.name : "unknown error");
    return { error: "unavailable" } as ExperienceJobCounts[K];
  }
}

/** Whether a step may start another email: under its count and its time budget. */
function mayContinue(deps: ExperienceJobDeps, startedAt: number, claimed: number, limit: number): boolean {
  return claimed < limit && deps.now().getTime() - startedAt < EXPERIENCE_JOB_LIMITS.sendBudgetMs;
}

/**
 * Host replies: the reply and a one-time link to answer it (the token in the URL fragment only), one claimed
 * at a time. A host message about a booking made on this site (#285 slice 6b) links to the booking page with a fresh
 * one-time grant instead (none while the page is off or can no longer be opened). A transient failure ends the step:
 * the server is struggling, and the rest waits for the next run.
 */
async function sendQuestionReplies(deps: ExperienceJobDeps): Promise<QuestionReplyCounts> {
  const startedAt = deps.now().getTime();
  let claimed = 0;
  let sent = 0;
  let retried = 0;
  let failed = 0;
  while (mayContinue(deps, startedAt, claimed, EXPERIENCE_JOB_LIMITS.replies)) {
    const [reply] = await deps.questions.claimReplyDeliveries({
      limit: 1,
      leaseSeconds: EXPERIENCE_JOB_LIMITS.replyLeaseSeconds,
      linkTtlDays: EXPERIENCE_JOB_LIMITS.replyLinkTtlDays,
    });
    if (!reply) break;
    claimed += 1;
    let email;
    if (reply.kind === "BOOKING" || reply.kind === "BOOKING_SUPPORT") {
      // A grant per email: the raw token goes into this email's link only (#285 slice 6).
      const grant = deps.access ? await deps.access.issueBookingAccessGrant(reply.publicBookingId) : null;
      email = reply.kind === "BOOKING_SUPPORT"
        ? supportBookingMessageEmail(reply, { siteUrl: deps.siteUrl, bookingPageGrant: grant?.token ?? null })
        : bookingMessageEmail(reply, { siteUrl: deps.siteUrl, bookingPageGrant: grant?.token ?? null });
    } else {
      email = questionReplyEmail({
        siteUrl: deps.siteUrl,
        guestName: reply.guestName,
        hostName: reply.hostDisplayName,
        experienceTitle: reply.experienceTitle,
        reply: reply.english,
        guestLanguage: reply.guestLanguage,
        japanese: reply.japanese,
        replyToken: reply.replyToken,
        linkTtlDays: EXPERIENCE_JOB_LIMITS.replyLinkTtlDays,
      });
    }
    // A booking thread's message carries its bounce-feedback reference (#128); a reply before booking has none.
    const result = await deps.mailer.sendMail(reply.kind === "QUESTION"
      ? { to: reply.guestEmail, ...email }
      : { to: reply.guestEmail, ...email, deliveryRef: reply.deliveryRef });
    const status = await deps.questions.recordReplyDelivery(reply.messageId, result.ok ? "SENT" : result.failure === "transient" ? "RETRY" : "FAILED");
    if (status === "SENT") sent += 1;
    else if (status === "FAILED") failed += 1;
    else retried += 1;
    if (!result.ok && result.failure === "transient") break;
  }
  return { claimed, sent, retried, failed };
}

/** Booking confirmations of guest bookings (`booking.confirmed`), one claimed at a time, as the replies. */
async function sendBookingConfirmations(deps: ExperienceJobDeps): Promise<BookingConfirmationCounts> {
  const startedAt = deps.now().getTime();
  let claimed = 0;
  let abandoned = 0;
  let sent = 0;
  let skipped = 0;
  let retried = 0;
  let failed = 0;
  while (mayContinue(deps, startedAt, claimed, EXPERIENCE_JOB_LIMITS.confirmations)) {
    const claim = await deps.confirmations.claimBookingConfirmations({
      limit: 1,
      leaseSeconds: EXPERIENCE_JOB_LIMITS.confirmationLeaseSeconds,
    });
    abandoned += claim.abandoned;
    const [confirmation] = claim.confirmations;
    if (!confirmation) break;
    claimed += 1;
    if (confirmation.email === null) {
      await deps.confirmations.completeBookingConfirmation(confirmation.id);
      skipped += 1;
      continue;
    }
    // A grant per email: the raw token goes into this email's link only (#285 slice 6).
    const grant = deps.access ? await deps.access.issueBookingAccessGrant(confirmation.email.publicBookingId) : null;
    const email = bookingConfirmationEmail(confirmation.email, { siteUrl: deps.siteUrl, now: deps.now(), bookingPageGrant: grant?.token ?? null });
    const result = await deps.mailer.sendMail({ to: confirmation.email.guestEmail, ...email, deliveryRef: confirmation.deliveryRef });
    if (result.ok || result.failure === "permanent") {
      await deps.confirmations.completeBookingConfirmation(confirmation.id);
      if (result.ok) sent += 1;
      else failed += 1;
    } else {
      if (await deps.confirmations.retryBookingConfirmation(confirmation.id, confirmation.attempts) === "FAILED") failed += 1;
      else retried += 1;
      break;
    }
  }
  return { claimed, sent, skipped, retried, failed, abandoned };
}

/**
 * 取消と返金 (#285 slice 7): the guest's notices of a cancellation, a refund Stripe finished and a declined request, one
 * claimed at a time as the confirmations, each with a fresh link to the booking page while the page is on.
 */
async function sendBookingNotices(deps: ExperienceJobDeps): Promise<BookingNoticeCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.notices)) {
    const claim = await deps.notices.claimBookingNotices({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.noticeLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [notice] = claim.notices;
    if (!notice) break;
    counts.claimed += 1;
    if (notice.email === null) {
      await deps.notices.completeBookingNotice(notice.id);
      counts.skipped += 1;
      continue;
    }
    const grant = deps.access ? await deps.access.issueBookingAccessGrant(notice.email.publicBookingId) : null;
    const email = bookingNoticeEmail(notice.email, { siteUrl: deps.siteUrl, bookingPageGrant: grant?.token ?? null });
    const result = await deps.mailer.sendMail({ to: notice.email.guestEmail, ...email, deliveryRef: notice.deliveryRef });
    if (result.ok || result.failure === "permanent") {
      await deps.notices.completeBookingNotice(notice.id);
      if (result.ok) counts.sent += 1;
      else counts.failed += 1;
    } else {
      if (await deps.notices.retryBookingNotice(notice.id, notice.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

async function sendManagedBookingMails(
  deps: ExperienceJobDeps,
  source: NonNullable<ExperienceJobDeps["managedBookingMail"]>,
): Promise<BookingConfirmationCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };

  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.managedMails)) {
    const claim = await source.outbox.claimManagedGuestMails({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.confirmationLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [row] = claim.mails;
    if (!row) break;
    counts.claimed += 1;
    if (!row.email) {
      await source.outbox.completeManagedGuestMail(row.id); counts.skipped += 1; continue;
    }
    let checkout: RetrievedPlatformCheckout | undefined;
    if (row.email.kind === "PAYMENT_READY" || (row.email.kind === "REQUEST_EXPIRED" && row.email.checkoutSessionRef)) {
      try {
        checkout = await source.retrieveCheckout({ booking: row.email.booking, checkoutSessionId: row.email.checkoutSessionRef! });
      } catch {
        if (await source.outbox.retryManagedGuestMail(row.id, row.attempts) === "FAILED") counts.failed += 1;
        else counts.retried += 1;
        break;
      }
      if (row.email.kind === "REQUEST_EXPIRED" && checkout.status === "open") {
        if (await source.outbox.retryManagedGuestMail(row.id, row.attempts) === "FAILED") counts.failed += 1;
        else counts.retried += 1;
        break;
      }
      if (row.email.kind === "PAYMENT_READY" && checkout.status === "open"
        && (Date.parse(checkout.expiresAtUtc) <= deps.now().getTime()
          || Date.parse(checkout.expiresAtUtc) > Date.parse(row.email.holdExpiresAtUtc))) {
        if (await source.outbox.retryManagedGuestMail(row.id, row.attempts) === "FAILED") counts.failed += 1;
        else counts.retried += 1;
        break;
      }
    }
    const checkoutStatus = checkout?.status;
    if (!await source.outbox.managedGuestMailStillSendable(row.id, { kind: row.email.kind, ...(checkoutStatus ? { checkoutStatus } : {}) })) {
      await source.outbox.completeManagedGuestMail(row.id); counts.skipped += 1; continue;
    }
    const rendered = managedGuestBookingEmail(row.email, checkout?.status === "open"
      ? { checkoutUrl: checkout.checkoutUrl, checkoutExpiresAtUtc: checkout.expiresAtUtc, now: deps.now() }
      : { now: deps.now() });
    const result = await deps.mailer.sendMail({ to: row.email.guestEmail, ...rendered, deliveryRef: row.deliveryRef });
    if (result.ok || result.failure === "permanent") {
      await source.outbox.completeManagedGuestMail(row.id);
      if (result.ok) counts.sent += 1; else counts.failed += 1;
    } else {
      if (await source.outbox.retryManagedGuestMail(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }

  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.managedMails)) {
    const claim = await source.outbox.claimManagedOperationsMails({
      limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.confirmationLeaseSeconds, includeProvider: source.providerRecipient !== undefined,
    });
    counts.abandoned += claim.abandoned;
    const [row] = claim.mails;
    if (!row) break;
    counts.claimed += 1;
    if (!row.email) {
      await source.outbox.completeManagedOperationsMail(row.id); counts.skipped += 1; continue;
    }
    const providerMail = row.email.role === "PROVIDER";
    const recipient = providerMail ? source.providerRecipient?.(row.email.productId) : source.officeRecipient;
    if (!recipient || (providerMail && recipient.toLowerCase() === source.officeRecipient.toLowerCase())) {
      await source.outbox.completeManagedOperationsMail(row.id); counts.skipped += 1; continue;
    }
    const result = await deps.mailer.sendMail({ to: recipient, ...managedOperationsBookingEmail(row.email, deps.siteUrl) });
    if (result.ok || result.failure === "permanent") {
      await source.outbox.completeManagedOperationsMail(row.id);
      if (result.ok) counts.sent += 1; else counts.failed += 1;
    } else {
      if (await source.outbox.retryManagedOperationsMail(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/**
 * The links "Find your booking" asked for (#285 slice 6), one claimed at a time as the confirmations, each with a
 * fresh one-time grant. A booking whose page can no longer be opened (cancelled, erased, long over) gets nothing.
 */
async function sendBookingLinks(deps: ExperienceJobDeps, access: NonNullable<ExperienceJobDeps["access"]>): Promise<BookingLinkCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.bookingLinks)) {
    const claim = await deps.bookingLinks.claimBookingLinks({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.bookingLinkLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [link] = claim.links;
    if (!link) break;
    counts.claimed += 1;
    const grant = link.email ? await access.issueBookingAccessGrant(link.email.publicBookingId) : null;
    if (!link.email || !grant) {
      await deps.bookingLinks.completeBookingLink(link.id);
      counts.skipped += 1;
      continue;
    }
    const email = bookingLinkEmail(link.email, { siteUrl: deps.siteUrl, bookingPageGrant: grant.token });
    const result = await deps.mailer.sendMail({ to: link.email.guestEmail, ...email, deliveryRef: link.deliveryRef });
    if (result.ok || result.failure === "permanent") {
      await deps.bookingLinks.completeBookingLink(link.id);
      if (result.ok) counts.sent += 1;
      else counts.failed += 1;
    } else {
      if (await deps.bookingLinks.retryBookingLink(link.id, link.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/** One thank-you email per ATTENDED mark. Recheck eligibility when issuing its token, after claiming. */
async function sendReviewInvitations(deps: ExperienceJobDeps, source: NonNullable<ExperienceJobDeps["reviewInvitations"]>): Promise<BookingConfirmationCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.reviewInvitations)) {
    const claim = await source.outbox.claimReviewInvitations({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.reviewInvitationLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [row] = claim.invitations;
    if (!row) break;
    counts.claimed += 1;
    if (!row.email) {
      await source.outbox.completeReviewInvitation(row.id);
      counts.skipped += 1;
      continue;
    }
    let token: string;
    try {
      ({ token } = await source.reviews.issueInvitation({
        providerId: row.email.providerId, bookingId: row.email.bookingId, ttlDays: GUEST_REVIEW_LIMITS.invitationTtlDaysMax,
      }));
    } catch (error) {
      if (!(error instanceof StoreNotFoundError || error instanceof StoreConflictError)) throw error;
      await source.outbox.completeReviewInvitation(row.id);
      counts.skipped += 1;
      continue;
    }
    const mail = reviewInvitationEmail(row.email, { siteUrl: deps.siteUrl, token });
    const result = await deps.mailer.sendMail({ to: row.email.guestEmail, ...mail, deliveryRef: row.deliveryRef });
    if (result.ok || result.failure === "permanent") {
      await source.outbox.completeReviewInvitation(row.id);
      if (result.ok) counts.sent += 1;
      else counts.failed += 1;
    } else {
      if (await source.outbox.retryReviewInvitation(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/** A single private guide email per confirmed booking, with an attached photo and the booking's own page link. */
async function sendMeetingGuides(deps: ExperienceJobDeps, source: NonNullable<ExperienceJobDeps["meetingGuides"]>): Promise<BookingConfirmationCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.meetingGuides)) {
    const claim = await source.outbox.claimMeetingGuideDayBefore({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.meetingGuideLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [row] = claim.guides;
    if (!row) break;
    counts.claimed += 1;
    if (!row.email || !deps.access) {
      await source.outbox.completeMeetingGuideDayBefore(row.id);
      counts.skipped += 1;
      continue;
    }
    let photo: Uint8Array;
    try {
      photo = await source.photos.read(row.email.photoAssetId);
      if (photo.byteLength === 0 || photo.byteLength > 10 * 1024 * 1024) throw new Error("Invalid meeting photo");
    } catch {
      if (await source.outbox.retryMeetingGuideDayBefore(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
    const grant = await deps.access.issueBookingAccessGrant(row.email.publicBookingId);
    if (!grant) {
      await source.outbox.completeMeetingGuideDayBefore(row.id);
      counts.skipped += 1;
      continue;
    }
    const email = bookingMeetingGuideEmail(row.email, { siteUrl: deps.siteUrl, bookingPageGrant: grant.token, photo });
    const result = await deps.mailer.sendMail({ to: row.email.guestEmail, ...email, deliveryRef: row.deliveryRef });
    if (result.ok || result.failure === "permanent") {
      await source.outbox.completeMeetingGuideDayBefore(row.id);
      if (result.ok) counts.sent += 1;
      else counts.failed += 1;
    } else {
      if (await source.outbox.retryMeetingGuideDayBefore(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/**
 * 返金の自動再送 (#285 slice 7b): a cancellation commits its refund first and sends it after, so a send that never
 * reached Stripe (Stripe down, the process stopped) leaves a refund the guest was told had started. The store hands out
 * one that is old enough, not held and under its attempt limit, one claimed at a time; Stripe is asked by our refund ID
 * first and the create carries it as the idempotency key, so a send that ran twice still refunds once. When Stripe
 * cannot be reached the step stops for this run. A refund still unsent after the limit stays on support's list.
 */
async function resendRefunds(deps: ExperienceJobDeps, refunds: NonNullable<ExperienceJobDeps["refunds"]>): Promise<RefundResendCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, failed: 0, retried: 0 };
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.refunds)) {
    const [refund] = await refunds.cancellations.claimRefundsToSend({
      limit: 1,
      olderThanSeconds: EXPERIENCE_JOB_LIMITS.refundGraceSeconds,
      leaseSeconds: EXPERIENCE_JOB_LIMITS.refundLeaseSeconds,
    });
    if (!refund) break;
    counts.claimed += 1;
    const [result] = await sendRefunds([refund], { cancellations: refunds.cancellations, submit: refunds.submit });
    if (result?.status === "REQUESTED") {
      counts.retried += 1;
      break;
    }
    if (result?.status === "FAILED") counts.failed += 1;
    else counts.sent += 1;
  }
  return counts;
}

/**
 * What guests wrote to hosts, in Japanese: one message claimed right before its call, so each call has the
 * whole lease. A failed call puts the message back for later (2, 4, 8, 16 minutes; given up after 5 tries,
 * when the host reads the English). When the API cannot be reached the step stops for this run instead of
 * waiting out a timeout per message.
 */
async function translateGuestMessages(deps: ExperienceJobDeps, translator: Translator): Promise<TranslationCounts> {
  const started = deps.now().getTime();
  const counts = { claimed: 0, translated: 0, retried: 0, failed: 0, closed: 0, abandoned: 0 };
  while (counts.claimed < EXPERIENCE_JOB_LIMITS.translations && deps.now().getTime() - started < EXPERIENCE_JOB_LIMITS.translationBudgetMs) {
    const claim = await deps.translations.claimTranslations({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.translationLeaseSeconds });
    counts.closed += claim.closed;
    counts.abandoned += claim.abandoned;
    const [message] = claim.translations;
    if (!message) break;
    counts.claimed += 1;
    const result = await translator(guestMessageToJapanese(message.text));
    if (result.ok) {
      await deps.translations.recordTranslation(message.id, result.text);
      counts.translated += 1;
      continue;
    }
    if (await deps.translations.retryTranslation(message.id, message.attempts) === "FAILED") counts.failed += 1;
    else counts.retried += 1;
    if (result.failure === "unavailable") break;
  }
  return counts;
}

type HostMail = NonNullable<ExperienceJobDeps["hostMail"]>;

/**
 * The link that makes a new address the one a host's emails go to (#194), one claimed at a time as the confirmations: the
 * one-time token is made right before the email goes out (only its digest is kept), so a resent email's link replaces the
 * earlier one. A request no longer open (used, cancelled, an hour old, access ended) sends nothing.
 */
async function sendHostAddressConfirmations(deps: ExperienceJobDeps, hostMail: HostMail): Promise<HostMailCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.hostAddressConfirmations)) {
    const claim = await hostMail.outbox.claimAddressConfirmations({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.hostMailLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [row] = claim.confirmations;
    if (!row) break;
    counts.claimed += 1;
    const token = row.confirmation ? await hostMail.outbox.issueAddressConfirmationToken(row.confirmation.confirmationId) : null;
    if (!row.confirmation || !token) {
      await hostMail.outbox.completeAddressConfirmation(row.id);
      counts.skipped += 1;
      continue;
    }
    const email = hostAddressConfirmationEmail({ siteUrl: deps.siteUrl, token, expiresAt: row.confirmation.expiresAt, ...(row.confirmation.purpose === "registration" ? { purpose: "registration" as const } : {}) });
    const result = await deps.mailer.sendMail({ to: row.confirmation.email, ...email });
    if (result.ok || result.failure === "permanent") {
      await hostMail.outbox.completeAddressConfirmation(row.id);
      if (result.ok) counts.sent += 1;
      else counts.failed += 1;
    } else {
      if (await hostMail.outbox.retryAddressConfirmation(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/**
 * 「受取口座に追加の情報が必要です」 (#710): one claimed at a time. A row whose account is retired, no longer asking, or whose
 * recipient is no longer an OWNER with an address sends nothing. The email names no requirement and carries no Stripe link.
 */
async function sendHostPayoutAccountMails(deps: ExperienceJobDeps, hostMail: HostMail): Promise<HostMailCounts> {
  const outbox = hostMail.outbox;
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };
  if (!outbox.claimPayoutAccountMails || !outbox.completePayoutAccountMail || !outbox.retryPayoutAccountMail) return counts;
  const startedAt = deps.now().getTime();
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.hostPayoutAccountMails)) {
    const claim = await outbox.claimPayoutAccountMails({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.hostMailLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [row] = claim.mails;
    if (!row) break;
    counts.claimed += 1;
    if (row.to === null) {
      await outbox.completePayoutAccountMail(row.id);
      counts.skipped += 1;
      continue;
    }
    const result = await deps.mailer.sendMail({ to: row.to, ...hostPayoutAccountEmail({ siteUrl: deps.siteUrl, providerId: row.providerId }) });
    if (result.ok || result.failure === "permanent") {
      await outbox.completePayoutAccountMail(row.id);
      if (result.ok) counts.sent += 1;
      else counts.failed += 1;
    } else {
      if (await outbox.retryPayoutAccountMail(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/** 「送金の受取口座が必要です」 (#725): one claimed at a time; nothing is sent once the payout no longer waits for an account. */
async function sendHostAgentPayoutMails(deps: ExperienceJobDeps, hostMail: HostMail): Promise<HostMailCounts> {
  const outbox = hostMail.outbox;
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };
  if (!outbox.claimAgentPayoutMails || !outbox.completeAgentPayoutMail || !outbox.retryAgentPayoutMail) return counts;
  const startedAt = deps.now().getTime();
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.hostAgentPayoutMails)) {
    const claim = await outbox.claimAgentPayoutMails({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.hostMailLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [row] = claim.mails;
    if (!row) break;
    counts.claimed += 1;
    if (row.to === null) {
      await outbox.completeAgentPayoutMail(row.id);
      counts.skipped += 1;
      continue;
    }
    const result = await deps.mailer.sendMail({ to: row.to, ...hostAgentPayoutAccountEmail({ siteUrl: deps.siteUrl, providerId: row.providerId }) });
    if (result.ok || result.failure === "permanent") {
      await outbox.completeAgentPayoutMail(row.id);
      if (result.ok) counts.sent += 1;
      else counts.failed += 1;
    } else {
      if (await outbox.retryAgentPayoutMail(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/**
 * A host's emails about bookings (#194, owner decision 2026-11-01): this site's new and cancelled bookings to the OWNER, an OTA
 * booking that is new, cancelled or moved to the product's OWNER and operators, each to the address in use when it goes. The
 * words are the push's (the same event, with an OTA guest's kept name read now), and so are the rules: a day old, a row of
 * another shape or a kind turned off in 設定 › 通知 is not sent. One claimed at a time, as the confirmations.
 */
async function sendHostBookingMails(deps: ExperienceJobDeps, hostMail: HostMail): Promise<HostMailCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 };
  await hostMail.summaries?.enqueueDueDayBeforeSummaries(deps.now());
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.hostMails)) {
    const claim = await hostMail.outbox.claimBookingMails({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.hostMailLeaseSeconds });
    counts.abandoned += claim.abandoned;
    const [row] = claim.mails;
    if (!row) break;
    counts.claimed += 1;
    const parsed = hostPushEventFromOutbox({
      id: row.id,
      providerId: row.providerId,
      topic: row.notificationTopic,
      payload: row.guestName === null ? row.payload : { ...row.payload, guestName: row.guestName },
      attempts: row.attempts,
      createdAt: row.createdAt,
    }, deps.now().getTime());
    if (!parsed.ok || row.to === null || !(await hostMail.allowed(row.providerId, parsed.event.kind))) {
      await hostMail.outbox.completeBookingMail(row.id);
      counts.skipped += 1;
      continue;
    }
    const email = parsed.event.kind === "NEW_BOOKING" || parsed.event.kind === "CANCELLATION" || parsed.event.ota
      ? hostBookingEmail(parsed.event, { siteUrl: deps.siteUrl })
      : hostNotificationEmail(parsed.event, { siteUrl: deps.siteUrl });
    const result = await deps.mailer.sendMail({ to: row.to, ...email });
    if (result.ok || result.failure === "permanent") {
      await hostMail.outbox.completeBookingMail(row.id);
      if (result.ok) counts.sent += 1;
      else counts.failed += 1;
    } else {
      if (await hostMail.outbox.retryBookingMail(row.id, row.attempts) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/**
 * ホストのアカウント (ADR 0003): the sign-in links hosts asked for, oldest first. The store mints each link once, right
 * before its email (only the token's SHA-256 is kept); the raw token goes into this email's URL fragment and nowhere
 * else. An email that does not go is not tried again with the same link: the host asks for a new one. A transient
 * failure ends the step (the rest wait for the next run, within their 15 minutes).
 */
async function sendHostLoginLinks(deps: ExperienceJobDeps, hostLogins: NonNullable<ExperienceJobDeps["hostLogins"]>): Promise<HostLoginLinkCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, failed: 0 };
  const pending = await hostLogins.listPendingLoginRequests({ nowUtc: deps.now().toISOString(), limit: EXPERIENCE_JOB_LIMITS.hostLoginLinks });
  for (const requestId of pending) {
    if (!mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.hostLoginLinks)) break;
    counts.claimed += 1;
    const issued = await hostLogins.issueLoginLink({ requestId, nowUtc: deps.now().toISOString() });
    if (issued.kind === "skip") {
      counts.skipped += 1;
      continue;
    }
    const email = hostLoginLinkEmail({ siteUrl: deps.siteUrl, token: issued.token, expiresAt: issued.expiresAtUtc, minutes: HOST_ACCOUNT_LIMITS.linkTtlMinutes });
    const result = await deps.mailer.sendMail({ to: issued.toEmail, ...email });
    if (result.ok) {
      counts.sent += 1;
      continue;
    }
    counts.failed += 1;
    if (result.failure === "transient") break;
  }
  return counts;
}

/**
 * ホストの招待 (Epic #591, #596): the invitation links ops made, oldest first. The store mints each link once, right before
 * its email (only the token's SHA-256 is kept); the raw token goes into this email's URL fragment and nowhere else. An email
 * that does not go is not tried again with the same link: ops invites again. A transient failure ends the step (the rest
 * wait for the next run; an invitation lasts days).
 */
async function sendHostInvitations(deps: ExperienceJobDeps, invitations: NonNullable<ExperienceJobDeps["hostInvitations"]>): Promise<HostInvitationCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, skipped: 0, failed: 0 };
  const pending = await invitations.listPendingInvitations({ nowUtc: deps.now().toISOString(), limit: EXPERIENCE_JOB_LIMITS.hostInvitations });
  for (const invitationId of pending) {
    if (!mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.hostInvitations)) break;
    counts.claimed += 1;
    const issued = await invitations.issueInvitationLink({ invitationId, nowUtc: deps.now().toISOString() });
    if (issued.kind === "skip") {
      counts.skipped += 1;
      continue;
    }
    const email = hostInvitationEmail({ siteUrl: deps.siteUrl, token: issued.token, expiresAt: issued.expiresAtUtc });
    const result = await deps.mailer.sendMail({ to: issued.toEmail, ...email });
    if (result.ok) {
      counts.sent += 1;
      continue;
    }
    counts.failed += 1;
    if (result.failure === "transient") break;
  }
  return counts;
}

/**
 * The team invitations (#636): the ones that ran out are closed first (the address is cleared with them), then each pending
 * invitation gets its link minted and emailed, as sendHostInvitations does. An email that does not go is not tried again with
 * the same link: the OWNER invites again.
 */
async function sendHostTeamInvitations(deps: ExperienceJobDeps, invitations: NonNullable<ExperienceJobDeps["hostTeamInvitations"]>): Promise<HostTeamInvitationCounts> {
  const startedAt = deps.now().getTime();
  const closed = await invitations.closeExpired({ nowUtc: deps.now().toISOString(), limit: EXPERIENCE_JOB_LIMITS.hostTeamInvitationsClose });
  const counts = { claimed: 0, sent: 0, skipped: 0, failed: 0, closed };
  const pending = await invitations.listPending({ nowUtc: deps.now().toISOString(), limit: EXPERIENCE_JOB_LIMITS.hostTeamInvitations });
  for (const invitationId of pending) {
    if (!mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.hostTeamInvitations)) break;
    counts.claimed += 1;
    const issued = await invitations.issueLink({ invitationId, nowUtc: deps.now().toISOString() });
    if (issued.kind === "skip") {
      counts.skipped += 1;
      continue;
    }
    const email = hostTeamInvitationEmail({ siteUrl: deps.siteUrl, token: issued.token, expiresAt: issued.expiresAtUtc, providerDisplayName: issued.providerDisplayName });
    const result = await deps.mailer.sendMail({ to: issued.toEmail, ...email });
    if (result.ok) {
      counts.sent += 1;
      continue;
    }
    counts.failed += 1;
    if (result.failure === "transient") break;
  }
  return counts;
}

/**
 * 団体・個別の相談 (#532): the office's notice of each inquiry first, then the receipt to the person who wrote, one email
 * claimed at a time. A transient failure ends the step (the rest wait for the next run); a refusal for good is final.
 */
async function sendGroupInquiryMails(deps: ExperienceJobDeps, source: NonNullable<ExperienceJobDeps["groupInquiries"]>): Promise<GroupInquiryMailCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, retried: 0, failed: 0 };
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.groupInquiryMails)) {
    const [inquiry] = await source.mails.claimMails({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.groupInquiryMailLeaseSeconds });
    if (!inquiry) break;
    counts.claimed += 1;
    const staff = inquiry.recipient === "STAFF";
    const email = staff ? groupInquiryStaffEmail(inquiry, { siteUrl: deps.siteUrl }) : groupInquiryReceiptEmail(inquiry);
    const result = await deps.mailer.sendMail({ to: staff ? source.officeRecipient : inquiry.contactEmail, ...email });
    if (result.ok) {
      await source.mails.recordMail(inquiry.inquiryId, inquiry.recipient, "SENT");
      counts.sent += 1;
    } else if (result.failure === "permanent") {
      await source.mails.recordMail(inquiry.inquiryId, inquiry.recipient, "FAILED");
      counts.failed += 1;
    } else {
      if (await source.mails.recordMail(inquiry.inquiryId, inquiry.recipient, "RETRY") === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

/** 事務局への知らせ (#711): one notice claimed at a time; a transient failure ends the step, a refusal for good is final. */
async function sendOfficeNotices(deps: ExperienceJobDeps, source: NonNullable<ExperienceJobDeps["officeNotices"]>): Promise<OfficeNoticeCounts> {
  const startedAt = deps.now().getTime();
  const counts = { claimed: 0, sent: 0, retried: 0, failed: 0 };
  while (mayContinue(deps, startedAt, counts.claimed, EXPERIENCE_JOB_LIMITS.officeNotices)) {
    const [notice] = await source.notices.claimNotices({ limit: 1, leaseSeconds: EXPERIENCE_JOB_LIMITS.officeNoticeLeaseSeconds });
    if (!notice) break;
    counts.claimed += 1;
    const result = await deps.mailer.sendMail({ to: source.officeRecipient, ...officeNoticeEmail(notice, { siteUrl: deps.siteUrl }) });
    if (result.ok) {
      await source.notices.recordNotice(notice.providerId, notice.kind, "SENT", notice.claimToken, notice.dedupeKey);
      counts.sent += 1;
    } else if (result.failure === "permanent") {
      await source.notices.recordNotice(notice.providerId, notice.kind, "FAILED", notice.claimToken, notice.dedupeKey);
      counts.failed += 1;
    } else {
      if (await source.notices.recordNotice(notice.providerId, notice.kind, "RETRY", notice.claimToken, notice.dedupeKey) === "FAILED") counts.failed += 1;
      else counts.retried += 1;
      break;
    }
  }
  return counts;
}

export async function runExperienceJobs(deps: ExperienceJobDeps): Promise<ExperienceJobCounts> {
  const hostLogins = deps.hostLogins ?? null;
  // First: a host is waiting for this email.
  const hostLoginLinks = hostLogins ? await step(deps, "hostLoginLinks", () => sendHostLoginLinks(deps, hostLogins)) : undefined;
  const hostInvitationSource = deps.hostInvitations ?? null;
  const hostInvitations = hostInvitationSource ? await step(deps, "hostInvitations", () => sendHostInvitations(deps, hostInvitationSource)) : undefined;
  const hostTeamInvitationSource = deps.hostTeamInvitations ?? null;
  const hostTeamInvitations = hostTeamInvitationSource ? await step(deps, "hostTeamInvitations", () => sendHostTeamInvitations(deps, hostTeamInvitationSource)) : undefined;
  // 団体・個別の相談 (#532): a person asking the office is waiting too, and the office should hear at once.
  const groupInquiries = deps.groupInquiries ?? null;
  const groupInquiryMails = groupInquiries ? await step(deps, "groupInquiryMails", () => sendGroupInquiryMails(deps, groupInquiries)) : undefined;
  const officeNoticeSource = deps.officeNotices ?? null;
  const officeNotices = officeNoticeSource ? await step(deps, "officeNotices", () => sendOfficeNotices(deps, officeNoticeSource)) : undefined;
  const questionReplies = await step(deps, "questionReplies", () => sendQuestionReplies(deps));
  const bookingConfirmations = await step(deps, "bookingConfirmations", () => sendBookingConfirmations(deps));
  const meetingGuides = deps.meetingGuides
    ? await step(deps, "meetingGuides", () => sendMeetingGuides(deps, deps.meetingGuides!))
    : undefined;
  const bookingNotices = await step(deps, "bookingNotices", () => sendBookingNotices(deps));
  const managedBookingMails = deps.managedBookingMail
    ? await step(deps, "managedBookingMails", () => sendManagedBookingMails(deps, deps.managedBookingMail!))
    : undefined;
  const reviewInvitations = deps.reviewInvitations
    ? await step(deps, "reviewInvitations", () => sendReviewInvitations(deps, deps.reviewInvitations!))
    : undefined;
  const hostMail = deps.hostMail;
  const hostAddressConfirmations: ExperienceJobCounts["hostAddressConfirmations"] = hostMail
    ? await step(deps, "hostAddressConfirmations", () => sendHostAddressConfirmations(deps, hostMail))
    : { off: true };
  const hostBookingMails: ExperienceJobCounts["hostBookingMails"] = hostMail
    ? await step(deps, "hostBookingMails", () => sendHostBookingMails(deps, hostMail))
    : { off: true };
  // Only with the onboarding flag on (and an outbox that can claim them): before migration 0095 nothing here may touch its tables.
  const hostPayoutAccountMails = deps.hostPayoutAccountMails === true && hostMail?.outbox.claimPayoutAccountMails
    ? await step(deps, "hostPayoutAccountMails", () => sendHostPayoutAccountMails(deps, hostMail))
    : undefined;
  const hostAgentPayoutMails = deps.hostAgentPayoutMails === true && hostMail?.outbox.claimAgentPayoutMails
    ? await step(deps, "hostAgentPayoutMails", () => sendHostAgentPayoutMails(deps, hostMail))
    : undefined;
  const access = deps.access;
  const bookingLinks: ExperienceJobCounts["bookingLinks"] = access
    ? await step(deps, "bookingLinks", () => sendBookingLinks(deps, access))
    : { off: true };
  const refunds = deps.refunds;
  const bookingRefunds: ExperienceJobCounts["bookingRefunds"] = refunds
    ? await step(deps, "bookingRefunds", () => resendRefunds(deps, refunds))
    : { off: true };
  const translator = deps.translator;
  const guestTranslations: ExperienceJobCounts["guestTranslations"] = translator
    ? await step(deps, "guestTranslations", () => translateGuestMessages(deps, translator))
    : { off: true };
  const providerMediaCleanup: ExperienceJobCounts["providerMediaCleanup"] = deps.providerMediaCleanup
    ? await step(deps, "providerMediaCleanup", async () => {
      const counts = await cleanupProviderMedia(deps.providerMediaCleanup!, EXPERIENCE_JOB_LIMITS.providerMediaCleanup);
      if (counts.failed > 0) {
        const error = new Error("One or more provider media objects could not be removed.");
        error.name = "ProviderMediaCleanupError";
        throw error;
      }
      return counts;
    })
    : { off: true };
  const cutoff = () => new Date(deps.now().getTime() - EXPERIENCE_JOB_LIMITS.retentionDays * 86_400_000).toISOString();
  const guestErasure = await step(deps, "guestErasure", async () => ({
    erased: await deps.guests.eraseGuestData({ endedBefore: cutoff(), limit: EXPERIENCE_JOB_LIMITS.erasedPerStep }),
  }));
  const otaGuestErasure = await step(deps, "otaGuestErasure", async () => ({
    erased: await deps.otaGuests.eraseGuestDetails({ endedBefore: cutoff(), limit: EXPERIENCE_JOB_LIMITS.erasedPerStep }),
  }));
  const questionErasure = await step(deps, "questionErasure", async () => ({
    erased: await deps.questions.eraseInactiveThreads({ lastMessageBefore: cutoff(), limit: EXPERIENCE_JOB_LIMITS.erasedPerStep }),
  }));
  const bookingAccessPurge: ExperienceJobCounts["bookingAccessPurge"] = access
    ? await step(deps, "bookingAccessPurge", async () => ({ purged: await access.purgeExpiredAccess({ limit: EXPERIENCE_JOB_LIMITS.accessPurgedPerStep }) }))
    : { off: true };
  const meetingGuideSnapshotPurge: ExperienceJobCounts["meetingGuideSnapshotPurge"] = deps.meetingGuideSnapshots
    ? await step(deps, "meetingGuideSnapshotPurge", async () => ({
      purged: await deps.meetingGuideSnapshots!.purgeEndedSnapshots({
        endedBefore: new Date(deps.now().getTime() - BOOKING_ACCESS_LIMITS.daysAfterExperience * 86_400_000).toISOString(),
        limit: EXPERIENCE_JOB_LIMITS.accessPurgedPerStep,
      }),
    }))
    : undefined;
  const hostAddressPurge = await step(deps, "hostAddressPurge", async () => ({
    purged: await deps.hostAddresses.purge({ limit: EXPERIENCE_JOB_LIMITS.hostAddressesPurgedPerStep }),
  }));
  // After the refund resend and before the settlement: the host's share is sent once the refunds are known (#725). Off without its flag.
  const agentPayouts = deps.agentPayouts
    ? await step(deps, "agentPayouts", () => runAgentPayouts({ budgetMs: EXPERIENCE_JOB_LIMITS.sendBudgetMs, now: deps.now, ...deps.agentPayouts! }))
    : undefined;
  const settlementReconciliation = deps.settlementReconciliation
    ? await step(deps, "settlementReconciliation", () => runSettlementReconciliation(deps.settlementReconciliation!))
    : { off: true } as const;
  const hostAccountPurge = hostLogins
    ? await step(deps, "hostAccountPurge", async () => ({
      purged: await hostLogins.purgeExpired({ nowUtc: deps.now().toISOString(), limit: EXPERIENCE_JOB_LIMITS.hostAccountsPurgedPerStep }),
    }))
    : undefined;
  const adminSessions = deps.adminSessions ?? null;
  const adminSessionPurge = adminSessions
    ? await step(deps, "adminSessionPurge", async () => ({
      purged: await adminSessions.purgeExpired({ nowUtc: deps.now().toISOString(), limit: EXPERIENCE_JOB_LIMITS.adminSessionsPurgedPerStep }),
    }))
    : undefined;
  const metrics = deps.travelerMetrics ?? null;
  const travelerMetrics = metrics
    ? await step(deps, "travelerMetrics", () => metrics.aggregate(deps.now()))
    : undefined;
  return {
    ...(travelerMetrics ? { travelerMetrics } : {}),
    questionReplies, bookingConfirmations, bookingNotices, bookingLinks, bookingRefunds, guestTranslations, guestErasure, otaGuestErasure, questionErasure,
    bookingAccessPurge, hostAddressConfirmations, hostBookingMails, hostAddressPurge, providerMediaCleanup,
    ...(deps.settlementReconciliation ? { settlementReconciliation } : {}),
    ...(hostPayoutAccountMails ? { hostPayoutAccountMails } : {}),
    ...(hostAgentPayoutMails ? { hostAgentPayoutMails } : {}),
    ...(agentPayouts ? { agentPayouts } : {}),
    ...(meetingGuideSnapshotPurge ? { meetingGuideSnapshotPurge } : {}),
    ...(reviewInvitations ? { reviewInvitations } : {}),
    ...(meetingGuides ? { meetingGuides } : {}),
    ...(managedBookingMails ? { managedBookingMails } : {}),
    ...(hostLoginLinks ? { hostLoginLinks } : {}),
    ...(hostInvitations ? { hostInvitations } : {}),
    ...(hostTeamInvitations ? { hostTeamInvitations } : {}),
    ...(groupInquiryMails ? { groupInquiryMails } : {}),
    ...(officeNotices ? { officeNotices } : {}),
    ...(hostAccountPurge ? { hostAccountPurge } : {}),
    ...(adminSessionPurge ? { adminSessionPurge } : {}),
  };
}

/** True when the run did or failed anything worth a log line. */
export function experienceJobActivity(counts: ExperienceJobCounts): { failed: boolean; active: boolean } {
  const steps = Object.values(counts) as (object & Record<string, unknown>)[];
  const failed = steps.some(isFailedStep);
  const active = failed || steps.some((value) => ["claimed", "abandoned", "closed", "erased", "purged"].some((key) => typeof value[key] === "number" && (value[key] as number) > 0));
  return { failed, active };
}
