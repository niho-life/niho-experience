import { beforeEach, describe, expect, it, vi } from "vitest";
import { StoreAccessDeniedError, StoreNotFoundError } from "@niho-experience/experience-store";

const mocks = vi.hoisted(() => ({
  config: { hostConsoleEnabled: true, apiMode: "http" as "http" | "mock", experienceTranslateApiEnabled: false, experienceTranslateStandaloneApiEnabled: false, hostAccountsEnabled: false, guestBookingEnabled: true, nihoWebOrigin: "https://niho.example" },
  readHost: vi.fn(),
  usable: vi.fn(),
  create: vi.fn(),
  clear: vi.fn(),
  serviceIdToken: vi.fn(),
  upstreamFetch: vi.fn(),
  owner: vi.fn(),
  hostMock: false,
  providers: vi.fn(),
  standaloneSetting: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: mocks.config }));
vi.mock("./session", () => ({ accessTokenUsable: mocks.usable }));
vi.mock("./server", () => ({
  readHostSession: mocks.readHost,
  nihoApiFetch: () => mocks.upstreamFetch,
  siteOrigin: () => "https://experience.example",
  clearSessionCookie: mocks.clear,
  experienceHostServiceIdToken: mocks.serviceIdToken,
  isHostMock: () => mocks.hostMock,
  loadHostProviders: mocks.providers,
}));
vi.mock("@/host/site-bookings-server", () => ({ asTranslateOwner: mocks.owner }));
vi.mock("@/host/standalone-translation-settings-server", () => ({ loadStandaloneTranslationSetting: mocks.standaloneSetting }));
vi.mock("@niho-experience/api-client/experience-translate-rooms", () => ({ createExperienceTranslateRoomsClient: mocks.create }));

import { loadSiteTranslateRoomsClient, loadStandaloneTranslateRoomsClient, readEmptyTranslateBody, readStandaloneTranslateCreateBody, siteTranslateBookingEligible, translateRoomsEnabled, translateRoomsEntry, translateRoomsFailure, translateRoomsMutationAllowed } from "./translate-rooms-server";

const post = (body: BodyInit | null, headers: Record<string, string> = {}) => new Request("https://experience.example/host/api/translate/x", { method: "POST", headers: { origin: "https://experience.example", "sec-fetch-site": "same-origin", ...headers }, body });

function oversizedChunkedRequest(contentType = "application/json") {
  let cancelled = false;
  let sent = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) return;
      sent = true;
      controller.enqueue(new Uint8Array(2048).fill(0x78));
    },
    cancel() { cancelled = true; },
  });
  const init = { method: "POST", headers: { "content-type": contentType }, body, duplex: "half" } as RequestInit & { duplex: "half" };
  return { request: new Request("https://experience.example/host/api/translate/x", init), cancelled: () => cancelled };
}

describe("translate rooms server boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(mocks.config, { hostConsoleEnabled: true, apiMode: "http", experienceTranslateApiEnabled: false, experienceTranslateStandaloneApiEnabled: false, hostAccountsEnabled: false, guestBookingEnabled: true });
    mocks.usable.mockReturnValue(true);
    mocks.create.mockReturnValue({ marker: "translate-client" });
    mocks.serviceIdToken.mockResolvedValue("service-identity-token");
    mocks.hostMock = false;
    mocks.providers.mockResolvedValue({ status: "ok", providers: [{ id: "provider_1", legacyProviderId: "niho_provider_1", memberRole: "OWNER" }] });
    mocks.standaloneSetting.mockResolvedValue({ status: "live", enabled: true });
  });

  it("is open in mock mode, and in http only behind its own flag with the host console", () => {
    expect(translateRoomsEnabled()).toBe(false);
    mocks.config.experienceTranslateApiEnabled = true;
    mocks.config.guestBookingEnabled = false;
    expect(translateRoomsEnabled()).toBe(true);
    mocks.config.hostAccountsEnabled = true;
    expect(translateRoomsEnabled()).toBe(false);
    expect(translateRoomsEntry()).not.toBeNull();
    mocks.config.hostConsoleEnabled = false;
    expect(translateRoomsEnabled()).toBe(false);
    Object.assign(mocks.config, { hostConsoleEnabled: true, apiMode: "http", experienceTranslateStandaloneApiEnabled: true, experienceTranslateApiEnabled: false });
    expect(translateRoomsEnabled()).toBe(true);
    expect(translateRoomsEntry()).toBeNull();
    Object.assign(mocks.config, { hostConsoleEnabled: true, apiMode: "mock", experienceTranslateApiEnabled: false });
    expect(translateRoomsEnabled()).toBe(true);
    expect(translateRoomsEntry()).toEqual({ today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    mocks.config.hostConsoleEnabled = false;
    expect(translateRoomsEntry()).toBeNull();
  });

  it("maps NIHO's refusals without their bodies, clears the cookie on 401 and keeps 404 as not_found", async () => {
    const ended = translateRoomsFailure({ ok: false, kind: "rejected", status: 401 });
    expect(ended.status).toBe(401);
    expect(await ended.json()).toEqual({ error: "session_ended" });
    expect(mocks.clear).toHaveBeenCalledWith(ended);
    const serviceRejected = translateRoomsFailure({ ok: false, kind: "rejected", status: 401 }, { serviceAuth: true });
    expect(serviceRejected.status).toBe(502);
    expect(await serviceRejected.json()).toEqual({ error: "upstream_unavailable" });
    expect(mocks.clear).toHaveBeenCalledTimes(1);
    expect(await translateRoomsFailure({ ok: false, kind: "rejected", status: 403 }).json()).toEqual({ error: "permission_ended" });
    const missing = translateRoomsFailure({ ok: false, kind: "not_found" });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
    expect(translateRoomsFailure({ ok: false, kind: "conflict" }).status).toBe(409);
    expect(translateRoomsFailure({ ok: false, kind: "limited" }).status).toBe(429);
    expect(translateRoomsFailure({ ok: false, kind: "invalid_request" }).status).toBe(400);
    expect(translateRoomsFailure({ ok: false, kind: "network_error" }).status).toBe(502);
    expect(translateRoomsFailure({ ok: false, kind: "unexpected_response", status: 500 }).status).toBe(502);
    expect(missing.headers.get("cache-control")).toBe("private, no-store");
    expect(missing.headers.get("referrer-policy")).toBe("no-referrer");
    expect(missing.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("requires a same-origin mutation and an empty body", async () => {
    expect(translateRoomsMutationAllowed(post(null))).toBe(true);
    expect(translateRoomsMutationAllowed(post(null, { origin: "https://evil.example" }))).toBe(false);
    expect(translateRoomsMutationAllowed(new Request("https://experience.example/host/api/translate/x"))).toBe(true);
    expect(await readEmptyTranslateBody(post(null))).toBe(true);
    expect(await readEmptyTranslateBody(post("{}", { "content-type": "application/json" }))).toBe(true);
    expect(await readEmptyTranslateBody(post(JSON.stringify({ language: "fr" }), { "content-type": "application/json" }))).toBe(false);
    expect(await readEmptyTranslateBody(post("[]", { "content-type": "application/json" }))).toBe(false);
    expect(await readEmptyTranslateBody(post("not json", { "content-type": "application/json" }))).toBe(false);
    expect(await readEmptyTranslateBody(post("x".repeat(2048), { "content-type": "application/json" }))).toBe(false);
  });

  it("accepts only the bounded standalone language body", async () => {
    expect(await readStandaloneTranslateCreateBody(post('{"hostLanguage":"ja"}', { "content-type": "application/json" }))).toEqual({ hostLanguage: "ja" });
    expect(await readStandaloneTranslateCreateBody(post('{"hostLanguage":"en"}', { "content-type": "application/json" }))).toEqual({ hostLanguage: "en" });
    expect(await readStandaloneTranslateCreateBody(post('{"hostLanguage":"fr"}', { "content-type": "application/json" }))).toBeNull();
    expect(await readStandaloneTranslateCreateBody(post('{"hostLanguage":"ja","role":"host"}', { "content-type": "application/json" }))).toBeNull();
    expect(await readStandaloneTranslateCreateBody(post("{}", { "content-type": "application/json" }))).toBeNull();
    expect(await readStandaloneTranslateCreateBody(post('{"hostLanguage":"ja"}'))).toBeNull();
    expect(await readStandaloneTranslateCreateBody(post("x".repeat(2048), { "content-type": "application/json" }))).toBeNull();
  });

  it("cancels oversized chunked bodies without relying on Content-Length", async () => {
    const empty = oversizedChunkedRequest();
    expect(empty.request.headers.has("content-length")).toBe(false);
    expect(await readEmptyTranslateBody(empty.request)).toBe(false);
    expect(empty.cancelled()).toBe(true);

    const create = oversizedChunkedRequest();
    expect(create.request.headers.has("content-length")).toBe(false);
    expect(await readStandaloneTranslateCreateBody(create.request)).toBeNull();
    expect(create.cancelled()).toBe(true);
  });

  it("standaloneは現在OWNERのlocal idをNIHO idへ解決し、予約・売上条件を読まない", async () => {
    mocks.config.experienceTranslateApiEnabled = true;
    mocks.readHost.mockResolvedValue({ kind: "niho", accessToken: "sealed-host-token" });
    const loaded = await loadStandaloneTranslateRoomsClient("provider_1");
    expect(loaded).toEqual({ ok: true, serviceAuth: false, providerApiId: "niho_provider_1", client: { marker: "translate-client" } });
    expect(mocks.create).toHaveBeenCalledWith({ nihoWebOrigin: "https://niho.example", auth: { kind: "niho", accessToken: "sealed-host-token" }, fetch: mocks.upstreamFetch });
    expect(mocks.owner).not.toHaveBeenCalled();
  });

  it("Host Account OWNERはNIHO bearerではなくservice identityだけでlocal providerを送る", async () => {
    mocks.config.experienceTranslateStandaloneApiEnabled = true;
    mocks.config.hostAccountsEnabled = true;
    mocks.readHost.mockResolvedValue({ kind: "experience", hostAccountId: "hst_not-forwarded", sessionToken: "not-forwarded" });
    mocks.providers.mockResolvedValue({ status: "ok", providers: [{ id: "experience_provider_1", legacyProviderId: null, memberRole: "OWNER" }] });
    const loaded = await loadStandaloneTranslateRoomsClient("experience_provider_1");
    expect(loaded).toEqual({ ok: true, serviceAuth: true, providerApiId: "experience_provider_1", client: { marker: "translate-client" } });
    expect(mocks.create).toHaveBeenCalledWith({ nihoWebOrigin: "https://niho.example", auth: { kind: "experience-service", serviceIdToken: "service-identity-token" } });
    expect(mocks.owner).not.toHaveBeenCalled();
    expect(mocks.upstreamFetch).not.toHaveBeenCalled();
  });

  it("mockのNIHOホストはHTTP専用flagなしで合成standalone clientへ進む", async () => {
    Object.assign(mocks.config, { apiMode: "mock", experienceTranslateApiEnabled: false, experienceTranslateStandaloneApiEnabled: false });
    mocks.readHost.mockResolvedValue({ kind: "niho", accessToken: "mock-host-token" });

    const loaded = await loadStandaloneTranslateRoomsClient("provider_1");

    expect(loaded).toEqual({ ok: true, serviceAuth: false, providerApiId: "niho_provider_1", client: { marker: "translate-client" } });
    expect(mocks.usable).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledWith({ nihoWebOrigin: "https://niho.example", auth: { kind: "niho", accessToken: "mock-host-token" }, fetch: mocks.upstreamFetch });
  });

  it("provider settingがOFFならstandalone APIを閉じ、DB読込失敗もfail closedにする", async () => {
    mocks.config.experienceTranslateApiEnabled = true;
    mocks.readHost.mockResolvedValue({ kind: "niho", accessToken: "sealed-host-token" });
    mocks.standaloneSetting.mockResolvedValueOnce({ status: "live", enabled: false });
    const disabled = await loadStandaloneTranslateRoomsClient("provider_1");
    expect(disabled.ok).toBe(false);
    expect((disabled as { response: Response }).response.status).toBe(404);
    expect(mocks.create).not.toHaveBeenCalled();

    mocks.standaloneSetting.mockResolvedValueOnce({ status: "error" });
    const unavailable = await loadStandaloneTranslateRoomsClient("provider_1");
    expect(unavailable.ok).toBe(false);
    expect((unavailable as { response: Response }).response.status).toBe(502);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("standaloneは他role・他provider・欠けたmapping・失効identityを閉じる", async () => {
    mocks.config.experienceTranslateApiEnabled = true;
    mocks.readHost.mockResolvedValue({ kind: "niho", accessToken: "sealed-host-token" });
    for (const providers of [
      [{ id: "provider_1", legacyProviderId: "niho_provider_1", memberRole: "COHOST" }],
      [{ id: "provider_2", legacyProviderId: "niho_provider_2", memberRole: "OWNER" }],
      [{ id: "provider_1", legacyProviderId: "", memberRole: "OWNER" }],
    ]) {
      mocks.providers.mockResolvedValueOnce({ status: "ok", providers });
      const denied = await loadStandaloneTranslateRoomsClient("provider_1");
      expect(denied.ok).toBe(false);
      expect((denied as { response: Response }).response.status).toBe(404);
    }
    mocks.providers.mockResolvedValueOnce({ status: "rejected" });
    const rejected = await loadStandaloneTranslateRoomsClient("provider_1");
    expect((rejected as { response: Response }).response.status).toBe(401);
    expect(mocks.clear).toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("site createは確定・未取消・英語・当日以降だけを許可する", () => {
    const booking = { status: "CONFIRMED" as const, cancelledAtUtc: null, language: "EN" as const, localDate: "2026-11-03" };
    expect(siteTranslateBookingEligible(booking, "2026-11-03")).toBe(true);
    expect(siteTranslateBookingEligible({ ...booking, status: "PAYMENT_REVIEW" }, "2026-11-03")).toBe(false);
    expect(siteTranslateBookingEligible({ ...booking, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z" }, "2026-11-03")).toBe(false);
    expect(siteTranslateBookingEligible({ ...booking, language: "JA" }, "2026-11-03")).toBe(false);
    expect(siteTranslateBookingEligible({ ...booking, localDate: "2026-11-02" }, "2026-11-03")).toBe(false);
  });

  it("site BFFは現在のOWNERと予約所属を毎回照合し、createだけ状態を制限する", async () => {
    mocks.config.experienceTranslateApiEnabled = true;
    mocks.readHost.mockResolvedValue({ kind: "niho", accessToken: "sealed-host-token" });
    const booking = { status: "CONFIRMED", cancelledAtUtc: null, language: "EN", localDate: "2099-01-01" };
    const getGuestBookingForHost = vi.fn().mockResolvedValue(booking);
    mocks.owner.mockResolvedValue({ ok: true, bookings: { getGuestBookingForHost }, actor: { providerId: "provider_1", actorId: "owner_1", calendarRoleCeiling: "OWNER" } });
    expect((await loadSiteTranslateRoomsClient("provider_1", "booking_1", "create")).ok).toBe(true);
    expect(getGuestBookingForHost).toHaveBeenCalledWith(expect.objectContaining({ providerId: "provider_1" }), "booking_1", { ownerOnly: true });

    getGuestBookingForHost.mockResolvedValue({ ...booking, status: "CANCELLED", cancelledAtUtc: "2026-11-01T00:00:00.000Z" });
    const rejected = await loadSiteTranslateRoomsClient("provider_1", "booking_1", "create");
    expect(rejected.ok).toBe(false);
    expect((rejected as { response: Response }).response.status).toBe(409);
    // 自分の予約であれば、取消後もstatus/endのNIHO照合へ進める。
    expect((await loadSiteTranslateRoomsClient("provider_1", "booking_1", "status")).ok).toBe(true);
    expect((await loadSiteTranslateRoomsClient("provider_1", "booking_1", "end")).ok).toBe(true);

    getGuestBookingForHost.mockRejectedValueOnce(new StoreNotFoundError("Guest booking"));
    const otherBooking = await loadSiteTranslateRoomsClient("provider_1", "booking_other", "status");
    expect(otherBooking.ok).toBe(false);
    expect((otherBooking as { response: Response }).response.status).toBe(404);

    mocks.owner.mockResolvedValue({ ok: false, message: "other provider" });
    const other = await loadSiteTranslateRoomsClient("provider_2", "booking_1", "status");
    expect(other.ok).toBe(false);
    expect((other as { response: Response }).response.status).toBe(404);
  });

  it("sales OFFでも通訳flagとOWNER・Experience membershipが有効なら既存予約を照合する", async () => {
    mocks.config.experienceTranslateApiEnabled = true;
    mocks.config.guestBookingEnabled = false;
    mocks.readHost.mockResolvedValue({ kind: "niho", accessToken: "sealed-host-token" });
    const booking = { status: "CONFIRMED", cancelledAtUtc: null, language: "EN", localDate: "2099-01-01" };
    const getGuestBookingForHost = vi.fn().mockResolvedValue(booking);
    mocks.owner.mockResolvedValue({ ok: true, bookings: { getGuestBookingForHost }, actor: { providerId: "provider_1", actorId: "owner_1", calendarRoleCeiling: "OWNER" } });
    const result = await loadSiteTranslateRoomsClient("provider_1", "booking_1", "create");
    expect(result.ok).toBe(true);
    expect(getGuestBookingForHost).toHaveBeenCalledWith(expect.objectContaining({ providerId: "provider_1" }), "booking_1", { ownerOnly: true });
    expect(mocks.owner).toHaveBeenCalledWith("provider_1");
  });

  it("Experience OWNERは現在の予約所属の確認後にだけサービス認証で通訳し、OWNERを外れると更新できない", async () => {
    Object.assign(mocks.config, { experienceTranslateApiEnabled: true, hostAccountsEnabled: true, guestBookingEnabled: false });
    mocks.readHost.mockResolvedValue({ kind: "experience", hostAccountId: "host_1" });
    const getGuestBookingForHost = vi.fn().mockResolvedValue({ status: "CONFIRMED", cancelledAtUtc: null, language: "EN", localDate: "2099-01-01" });
    const actor = { providerId: "provider_1", actorId: "host_1", calendarRoleCeiling: "OWNER" };
    mocks.owner.mockResolvedValue({ ok: true, bookings: { getGuestBookingForHost }, actor });
    expect(await loadSiteTranslateRoomsClient("provider_1", "booking_1", "create")).toMatchObject({ ok: true, serviceAuth: true });
    expect(getGuestBookingForHost).toHaveBeenCalledWith(actor, "booking_1", { ownerOnly: true });
    expect(mocks.create).toHaveBeenCalledWith({
      nihoWebOrigin: "https://niho.example",
      auth: { kind: "experience-service", serviceIdToken: "service-identity-token" },
    });

    getGuestBookingForHost.mockRejectedValue(new StoreAccessDeniedError());
    expect(await loadSiteTranslateRoomsClient("provider_1", "booking_1", "status")).toMatchObject({ ok: false, response: { status: 404 } });
    expect(await loadSiteTranslateRoomsClient("provider_1", "booking_1", "end")).toMatchObject({ ok: false, response: { status: 404 } });
    expect(mocks.serviceIdToken).toHaveBeenCalledTimes(1);
  });

  it("mock site-bookingsは合成予約の所属と条件だけでsite clientへ進む", async () => {
    Object.assign(mocks.config, { apiMode: "mock", experienceTranslateApiEnabled: false });
    mocks.hostMock = true;
    mocks.readHost.mockResolvedValue({ accessToken: "mock-host-token", mockScenario: "site-bookings" });
    mocks.providers.mockResolvedValue({ status: "ok", providers: [{ id: "sample-provider-kitchen", memberRole: "OWNER" }] });
    expect((await loadSiteTranslateRoomsClient("sample-provider-kitchen", "00000000-0000-4000-8000-00000000b101", "create")).ok).toBe(true);
    const missing = await loadSiteTranslateRoomsClient("sample-provider-kitchen", "00000000-0000-4000-8000-00000000ffff", "create");
    expect(missing.ok).toBe(false);
    expect((missing as { response: Response }).response.status).toBe(404);
  });
});
