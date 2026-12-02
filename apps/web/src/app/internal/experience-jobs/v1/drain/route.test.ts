import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSessions, BookingCancellations, GuestBookingAccess, GuestBookingRepository, GuestMailOutbox, GuestQuestionRepository, GuestQuestionTranslations, HostAccounts, ProviderMediaCleanupRepository } from "@niho-experience/experience-store";

/** The experience mail job's trigger (#285 slice 5) with a synthetic Google identity, pool, mailer and run. */
const mocks = vi.hoisted(() => ({
  config: {
    guestMailEnabled: true,
    guestBookingEnabled: true,
    experienceJobsAudience: "https://experience.example/internal/experience-jobs",
    experienceJobsServiceAccountEmail: "experience-jobs@example.iam.gserviceaccount.com",
    siteUrl: "https://experience.example",
    guestMailReplyTo: { name: "NIHO support", address: "office@example.test" },
  },
  verifyIdToken: vi.fn(),
  pool: vi.fn(),
  mailer: vi.fn(),
  run: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: mocks.config }));
vi.mock("@/lib/experience/store-server", () => ({ experiencePool: mocks.pool }));
vi.mock("@/lib/mail/transport", () => ({ smtpMailer: mocks.mailer }));
vi.mock("@/lib/experience-jobs/drain", async (original) => ({ ...await original<typeof import("@/lib/experience-jobs/drain")>(), runExperienceJobs: mocks.run }));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    verifyIdToken = mocks.verifyIdToken;
  },
}));

import type { GoogleServiceTokenVerifier } from "@/lib/google-service-identity";
import type { ExperienceJobCounts, ExperienceJobDeps } from "@/lib/experience-jobs/drain";
import { experienceJobsDrainResponse } from "@/lib/experience-jobs/job";
import * as route from "./route";

const URL = "https://experience.example/internal/experience-jobs/v1/drain";
const counts = {
  questionReplies: { claimed: 2, sent: 1, retried: 1, failed: 0 },
  bookingConfirmations: { claimed: 1, sent: 1, skipped: 0, retried: 0, failed: 0, abandoned: 0 },
  bookingNotices: { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 },
  bookingLinks: { claimed: 1, sent: 1, skipped: 0, retried: 0, failed: 0, abandoned: 0 },
  bookingRefunds: { claimed: 1, sent: 1, failed: 0, retried: 0 },
  guestTranslations: { claimed: 1, translated: 1, retried: 0, failed: 0, closed: 0, abandoned: 0 },
  guestErasure: { erased: 0 },
  otaGuestErasure: { erased: 0 },
  questionErasure: { erased: 0 },
  bookingAccessPurge: { purged: 2 },
  hostAddressConfirmations: { claimed: 1, sent: 1, skipped: 0, retried: 0, failed: 0, abandoned: 0 },
  hostBookingMails: { claimed: 2, sent: 2, skipped: 0, retried: 0, failed: 0, abandoned: 0 },
  hostAddressPurge: { purged: 1 },
  providerMediaCleanup: { claimed: 1, deleted: 1, stale: 0, failed: 0 },
};
const idle = {
  questionReplies: { claimed: 0, sent: 0, retried: 0, failed: 0 },
  bookingConfirmations: { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 },
  bookingNotices: { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 },
  bookingLinks: { claimed: 0, sent: 0, skipped: 0, retried: 0, failed: 0, abandoned: 0 },
  bookingRefunds: { claimed: 0, sent: 0, failed: 0, retried: 0 },
  guestTranslations: { off: true },
  guestErasure: { erased: 0 },
  otaGuestErasure: { erased: 0 },
  questionErasure: { erased: 0 },
  bookingAccessPurge: { purged: 0 },
  hostAddressConfirmations: { off: true },
  hostBookingMails: { off: true },
  hostAddressPurge: { purged: 0 },
  providerMediaCleanup: { off: true },
};
const fakePool = { query: vi.fn(), connect: vi.fn() };
const fakeMailer = { sendMail: vi.fn(), close: vi.fn() };
const post = (headers: Record<string, string> = { authorization: "Bearer synthetic.jwt.token" }) => route.POST(new Request(URL, { method: "POST", headers }));
const payload = (overrides: Record<string, unknown> = {}) => ({
  getPayload: () => ({
    iss: "https://accounts.google.com",
    aud: mocks.config.experienceJobsAudience,
    email: mocks.config.experienceJobsServiceAccountEmail,
    email_verified: true,
    exp: Math.floor(Date.now() / 1000) + 300,
    iat: Math.floor(Date.now() / 1000),
    sub: "service-synthetic",
    ...overrides,
  }),
});

beforeEach(() => {
  vi.clearAllMocks();
  // No Stripe platform key unless a test sets one: refunds are not resent.
  vi.stubEnv("EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY", "");
  vi.stubEnv("EXPERIENCE_PUBLIC_MEDIA_BUCKET", "");
  vi.stubEnv("EXPERIENCE_MANAGED_PROVIDER_MAIL_RECIPIENTS", "");
  mocks.config.guestMailEnabled = true;
  mocks.verifyIdToken.mockResolvedValue(payload());
  mocks.pool.mockReturnValue(fakePool);
  mocks.mailer.mockReturnValue(fakeMailer);
  mocks.run.mockResolvedValue(counts);
});

describe("POST /internal/experience-jobs/v1/drain", () => {
  it("exports POST only, so every other method gets 405", () => {
    expect(Object.keys(route).sort()).toEqual(["POST", "dynamic"]);
    expect(route.dynamic).toBe("force-dynamic");
  });

  it("is 404 before identity, database or mail while guest mail is off", async () => {
    mocks.config.guestMailEnabled = false;
    const response = await post();
    expect(response.status).toBe(404);
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
    expect(mocks.pool).not.toHaveBeenCalled();
    expect(mocks.mailer).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("accepts only the scheduler's Google service identity", async () => {
    for (const headers of [{}, { authorization: "Basic synthetic" }, { cookie: "__Secure-niho_host_session=synthetic" }] as Record<string, string>[]) {
      expect((await post(headers)).status).toBe(401);
    }
    expect(mocks.verifyIdToken).not.toHaveBeenCalled();
    for (const claims of [
      { email: "host-push-job@example.iam.gserviceaccount.com" },
      { aud: "https://experience.example/internal/host-push" },
      { email_verified: false },
      { iss: "https://securetoken.google.com/project" },
      { exp: Math.floor(Date.now() / 1000) - 1 },
    ]) {
      mocks.verifyIdToken.mockResolvedValueOnce(payload(claims));
      const response = await post();
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "invalid_identity" });
    }
    expect(mocks.verifyIdToken).toHaveBeenCalledWith({ idToken: "synthetic.jwt.token", audience: mocks.config.experienceJobsAudience });
    expect(mocks.pool).not.toHaveBeenCalled();
    expect(mocks.mailer).not.toHaveBeenCalled();
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("is 503 when Google's keys, the experience DB or the SMTP credentials are not there", async () => {
    mocks.verifyIdToken.mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ETIMEDOUT" } }));
    const outage = await post();
    expect(outage.status).toBe(503);
    expect(await outage.json()).toEqual({ error: "identity_verification_unavailable" });
    mocks.pool.mockReturnValueOnce(null);
    expect((await post()).status).toBe(503);
    mocks.mailer.mockReturnValueOnce(null);
    const noMailer = await post();
    expect(noMailer.status).toBe(503);
    expect(await noMailer.json()).toEqual({ error: "unavailable" });
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("runs once on the experience DB with the SMTP mailer, answers its counts uncached, and closes the mailer", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const response = await post();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await response.json()).toEqual(counts);
    expect(mocks.run).toHaveBeenCalledOnce();
    const deps = mocks.run.mock.calls[0]![0];
    expect(deps.questions).toBeInstanceOf(GuestQuestionRepository);
    expect(deps.confirmations).toBeInstanceOf(GuestMailOutbox);
    expect(deps.bookingLinks).toBe(deps.confirmations);
    // The guest's booking page is on (#285 slice 6): its links go into the emails.
    expect(deps.access).toBeInstanceOf(GuestBookingAccess);
    expect(deps.guests).toBeInstanceOf(GuestBookingRepository);
    expect(deps.translations).toBeInstanceOf(GuestQuestionTranslations);
    // Translation is off in this configuration: no Claude API. Nor is there a Stripe key, so refunds are not resent.
    expect(deps.translator).toBeNull();
    expect(deps.refunds).toBeNull();
    expect(deps.providerMediaCleanup).toBeNull();
    expect(deps.mailer).toBe(fakeMailer);
    expect(deps.siteUrl).toBe("https://experience.example");
    expect(deps.now()).toBeInstanceOf(Date);
    expect(fakeMailer.close).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledExactlyOnceWith(`[experience-jobs] drain ${JSON.stringify(counts)}`);
    info.mockRestore();
  });

  it("resolves private managed provider recipients only inside the mail job and fails closed on non-canonical input", async () => {
    vi.stubEnv("EXPERIENCE_MANAGED_PROVIDER_MAIL_RECIPIENTS", JSON.stringify({ "product-synthetic": "provider@example.test" }));
    vi.spyOn(console, "info").mockImplementation(() => {});
    expect((await post()).status).toBe(200);
    const managed = mocks.run.mock.calls[0]![0].managedBookingMail;
    expect(managed?.officeRecipient).toBe("office@example.test");
    expect(managed?.providerRecipient?.("product-synthetic")).toBe("provider@example.test");
    expect(managed?.providerRecipient?.("other-product")).toBeNull();
    vi.mocked(console.info).mockRestore();

    vi.clearAllMocks();
    mocks.verifyIdToken.mockResolvedValue(payload()); mocks.pool.mockReturnValue(fakePool); mocks.mailer.mockReturnValue(fakeMailer);
    vi.stubEnv("EXPERIENCE_MANAGED_PROVIDER_MAIL_RECIPIENTS", '{"product-synthetic":"Provider@example.test"}');
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await post();
    expect(response.status).toBe(200);
    expect(mocks.run.mock.calls[0]![0].managedBookingMail?.providerRecipient).toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    expect(JSON.stringify(error.mock.calls)).not.toContain("Provider@example.test");
    error.mockRestore();
  });

  it("hands the run Stripe from the platform key in the environment, to send refunds again", async () => {
    vi.stubEnv("EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY", "sk_test_synthetic_platform_key_only");
    vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      expect((await post()).status).toBe(200);
      const deps = mocks.run.mock.calls[0]![0];
      expect(deps.refunds?.cancellations).toBeInstanceOf(BookingCancellations);
      expect(typeof deps.refunds?.submit).toBe("function");
    } finally {
      vi.mocked(console.info).mockRestore();
    }
  });

  it("enables revoked provider media cleanup only when public media storage is configured", async () => {
    const storage = { write: vi.fn(), read: vi.fn(), remove: vi.fn() };
    const run = vi.fn<(deps: ExperienceJobDeps) => Promise<ExperienceJobCounts>>(async () => idle as ExperienceJobCounts);
    const response = await experienceJobsDrainResponse(new Request(URL, { method: "POST", headers: { authorization: "Bearer synthetic.jwt.token" } }), {
      settings: { enabled: true, audience: mocks.config.experienceJobsAudience, serviceAccountEmail: mocks.config.experienceJobsServiceAccountEmail },
      verifier: { verify: vi.fn().mockResolvedValue({ ok: true, claims: { iss: "accounts.google.com", aud: mocks.config.experienceJobsAudience, email: mocks.config.experienceJobsServiceAccountEmail, emailVerified: true, exp: Math.floor(Date.now() / 1000) + 60 } }) },
      pool: () => fakePool as never,
      mailer: () => fakeMailer,
      mediaStorage: () => storage,
      run,
    });
    expect(response.status).toBe(200);
    const cleanup = run.mock.calls[0]![0].providerMediaCleanup;
    expect(cleanup?.repository).toBeInstanceOf(ProviderMediaCleanupRepository);
    expect(cleanup?.storage).toBe(storage);
  });

  it("sends Experience host accounts' sign-in links only while their flag is on (ADR 0003)", async () => {
    const run = vi.fn<(deps: ExperienceJobDeps) => Promise<ExperienceJobCounts>>(async () => idle as ExperienceJobCounts);
    const call = (hostAccounts: boolean) => experienceJobsDrainResponse(new Request(URL, { method: "POST", headers: { authorization: "Bearer synthetic.jwt.token" } }), {
      settings: { enabled: true, audience: mocks.config.experienceJobsAudience, serviceAccountEmail: mocks.config.experienceJobsServiceAccountEmail },
      verifier: { verify: vi.fn().mockResolvedValue({ ok: true, claims: { iss: "accounts.google.com", aud: mocks.config.experienceJobsAudience, email: mocks.config.experienceJobsServiceAccountEmail, emailVerified: true, exp: Math.floor(Date.now() / 1000) + 60 } }) },
      pool: () => fakePool as never,
      mailer: () => fakeMailer,
      hostAccounts,
      run,
    });
    expect((await call(true)).status).toBe(200);
    expect(run.mock.calls[0]![0].hostLogins).toBeInstanceOf(HostAccounts);
    expect((await call(false)).status).toBe(200);
    expect(run.mock.calls[1]![0].hostLogins).toBeNull();
  });

  it("deletes ended Admin sessions only while the Admin's Google login is on (ADR 0003)", async () => {
    const run = vi.fn<(deps: ExperienceJobDeps) => Promise<ExperienceJobCounts>>(async () => idle as ExperienceJobCounts);
    const call = (adminGoogleLogin: boolean) => experienceJobsDrainResponse(new Request(URL, { method: "POST", headers: { authorization: "Bearer synthetic.jwt.token" } }), {
      settings: { enabled: true, audience: mocks.config.experienceJobsAudience, serviceAccountEmail: mocks.config.experienceJobsServiceAccountEmail },
      verifier: { verify: vi.fn().mockResolvedValue({ ok: true, claims: { iss: "accounts.google.com", aud: mocks.config.experienceJobsAudience, email: mocks.config.experienceJobsServiceAccountEmail, emailVerified: true, exp: Math.floor(Date.now() / 1000) + 60 } }) },
      pool: () => fakePool as never,
      mailer: () => fakeMailer,
      adminGoogleLogin,
      run,
    });
    expect((await call(true)).status).toBe(200);
    expect(run.mock.calls[0]![0].adminSessions).toBeInstanceOf(AdminSessions);
    expect((await call(false)).status).toBe(200);
    expect(run.mock.calls[1]![0].adminSessions).toBeNull();
  });

  it("puts no booking page link in the emails while booking on this site is off", async () => {
    mocks.config.guestBookingEnabled = false;
    try {
      vi.spyOn(console, "info").mockImplementation(() => {});
      expect((await post()).status).toBe(200);
      expect(mocks.run.mock.calls[0]![0].access).toBeNull();
    } finally {
      mocks.config.guestBookingEnabled = true;
      vi.mocked(console.info).mockRestore();
    }
  });

  it("logs nothing for a run that found nothing", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    mocks.run.mockResolvedValueOnce(idle);
    expect((await post()).status).toBe(200);
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });

  it("answers 503 with the counts when a step failed, and logs one line with the error class only", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.run.mockImplementationOnce(async (deps) => {
      deps.onStepError("bookingConfirmations", "TypeError");
      return { ...counts, bookingConfirmations: { error: "unavailable" } };
    });
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ...counts, bookingConfirmations: { error: "unavailable" } });
    expect(error).toHaveBeenCalledExactlyOnceWith(`[experience-jobs] drain ${JSON.stringify({ ...counts, bookingConfirmations: { error: "unavailable" }, errors: { bookingConfirmations: "TypeError" } })}`);
    expect(fakeMailer.close).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("is 503 when the run itself throws, logs no message, and still closes the mailer", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.run.mockRejectedValueOnce(new Error("guest@example.com synthetic"));
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/example\.com|synthetic/);
    expect(fakeMailer.close).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});

describe("experienceJobsDrainResponse dependencies", () => {
  const settings = { enabled: true, audience: "https://experience.example/internal/experience-jobs", serviceAccountEmail: "experience-jobs@example.iam.gserviceaccount.com" };
  const claims = { iss: "accounts.google.com", aud: settings.audience, email: settings.serviceAccountEmail, emailVerified: true, exp: Math.floor(Date.now() / 1000) + 60 };
  const verifier = (result: Awaited<ReturnType<GoogleServiceTokenVerifier["verify"]>>): GoogleServiceTokenVerifier => ({ verify: vi.fn().mockResolvedValue(result) });
  const request = new Request(URL, { method: "POST", headers: { authorization: "Bearer synthetic.jwt.token" } });

  it("separates an invalid identity from a verification outage", async () => {
    const run = vi.fn(async () => counts);
    expect((await experienceJobsDrainResponse(request, { settings, verifier: verifier({ ok: false, kind: "invalid" }), run })).status).toBe(401);
    expect((await experienceJobsDrainResponse(request, { settings, verifier: verifier({ ok: false, kind: "outage" }), run })).status).toBe(503);
    expect((await experienceJobsDrainResponse(request, { settings: { ...settings, enabled: false }, verifier: verifier({ ok: true, claims }), run })).status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });

  it("resends refunds Stripe never accepted only with booking on this site on and the platform Stripe key present", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const submit = vi.fn();
    const run = vi.fn<(deps: unknown) => Promise<typeof counts>>(async () => counts);
    const respond = (extra: Parameters<typeof experienceJobsDrainResponse>[1]) => experienceJobsDrainResponse(request, {
      settings, verifier: verifier({ ok: true, claims }), pool: () => fakePool as never, mailer: () => fakeMailer, translator: () => null, run, ...extra,
    });
    const refundsOf = (call: number) => (run.mock.calls[call]![0] as { refunds: { cancellations: unknown; submit: unknown } | null }).refunds;
    try {
      expect((await respond({ bookingPages: true, refundSubmitter: () => submit })).status).toBe(200);
      expect(refundsOf(0)?.cancellations).toBeInstanceOf(BookingCancellations);
      expect(refundsOf(0)?.submit).toBe(submit);

      // No platform key: off.
      expect((await respond({ bookingPages: true, refundSubmitter: () => null })).status).toBe(200);
      expect(refundsOf(1)).toBeNull();

      // Booking on this site off: off, and the key is not even read.
      const refundSubmitter = vi.fn(() => submit);
      expect((await respond({ bookingPages: false, refundSubmitter })).status).toBe(200);
      expect(refundsOf(2)).toBeNull();
      expect(refundSubmitter).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
    }
  });

  it("runs every step against an unreachable database and reports each as failed, without its message", async () => {
    const { runExperienceJobs: realRun } = await vi.importActual<typeof import("@/lib/experience-jobs/drain")>("@/lib/experience-jobs/drain");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432 (guest@example.com)"), { code: "ECONNREFUSED" });
    const pool = { query: vi.fn().mockRejectedValue(down), connect: vi.fn().mockRejectedValue(down) };
    const mailer = { sendMail: vi.fn(), close: vi.fn() };
    const translator = vi.fn();
    const response = await experienceJobsDrainResponse(request, {
      settings, verifier: verifier({ ok: true, claims }), pool: () => pool as never, mailer: () => mailer, translator: () => translator, refundSubmitter: () => vi.fn(), run: realRun,
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      questionReplies: { error: "unavailable" },
      bookingConfirmations: { error: "unavailable" },
      bookingNotices: { error: "unavailable" },
      managedBookingMails: { error: "unavailable" },
      bookingLinks: { error: "unavailable" },
      bookingRefunds: { error: "unavailable" },
      guestTranslations: { error: "unavailable" },
      guestErasure: { error: "unavailable" },
      otaGuestErasure: { error: "unavailable" },
      officeNotices: { error: "unavailable" },
      questionErasure: { error: "unavailable" },
      bookingAccessPurge: { error: "unavailable" },
      // Host email is off here (#194); the addresses of hosts whose access ended still go.
      hostAddressConfirmations: { off: true },
      hostBookingMails: { off: true },
      hostAddressPurge: { error: "unavailable" },
      providerMediaCleanup: { off: true },
      travelerMetrics: { error: "unavailable" },
      meetingGuideSnapshotPurge: { error: "unavailable" },
    });
    expect(pool.connect).toHaveBeenCalledTimes(7);
    // The five steps that query directly, the claim of refunds to send again, and snapshot purge. The office notices (#711) claim through a connection.
    // 分析の数え始め (#945): one more, its first statement (the expired raw rows), after which the step stops.
    expect(pool.query).toHaveBeenCalledTimes(8);
    expect(mailer.sendMail).not.toHaveBeenCalled();
    expect(translator).not.toHaveBeenCalled();
    expect(mailer.close).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/example\.com|10\.0\.0\.1|ECONNREFUSED/);
    error.mockRestore();
  });
});
