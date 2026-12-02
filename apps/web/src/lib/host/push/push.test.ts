import { describe, expect, it, vi } from "vitest";
import { generateVapidKeys } from "@niho-experience/web-push";

vi.mock("server-only", () => ({}));

import { HOST_PUSH_SEEN_WITHIN_MS, notifyHostDevices, type HostPushDeps } from "./notify";
import { HOST_PUSH_TITLES, hostPushDelivery, hostPushOtaTitle, hostPushPayload, hostPushTestPayload, hostPushTopic, type HostPushEvent } from "./payload";

const event: HostPushEvent = {
  providerId: "sample-provider-kitchen",
  kind: "NEW_BOOKING",
  experienceTitle: "Kamakura Community Dinner with Locals",
  startsAt: "2026-10-22T09:00:00Z",
  seats: 3,
  url: "/host/bookings?filter=pending&booking=bk-2041",
  tag: "booking-bk-2041",
};

describe("hostPushPayload: what a lock screen may show (#177 P2)", () => {
  it("says the kind, the experience, the time in Japan and the party size", () => {
    expect(JSON.parse(hostPushPayload({ ...event, badgeCount: 2 }))).toEqual({
      v: 1,
      title: "新しい予約・申込",
      body: "Kamakura Community Dinner with Locals · 10/22（木）18:00 · 3名",
      url: "/host/bookings?filter=pending&booking=bk-2041",
      tag: "booking-bk-2041",
      badge: 2,
      web_push: 8030,
      mutable: true,
      notification: {
        title: "新しい予約・申込",
        body: "Kamakura Community Dinner with Locals · 10/22（木）18:00 · 3名",
        navigate: "/host/bookings?filter=pending&booking=bk-2041",
        tag: "booking-bk-2041",
        lang: "ja",
        dir: "ltr",
        data: { url: "/host/bookings?filter=pending&booking=bk-2041", badge: 2 },
        app_badge: "2",
      },
    });
  });

  it("is also a Declarative Web Push message (#177 P3): the same words, where a tap goes, and one notification per tag", () => {
    const origin = "https://experience.example.test";
    const message = JSON.parse(hostPushPayload({ ...event, badgeCount: 0 }, origin));
    // The legacy fields stay for /host/sw.js and for browsers without declarative push.
    expect(message).toMatchObject({ v: 1, title: "新しい予約・申込", url: "/host/bookings?filter=pending&booking=bk-2041", tag: "booking-bk-2041", badge: 0 });
    expect(message.web_push).toBe(8030);
    expect(message.mutable).toBe(true);
    expect(message.notification).toEqual({
      title: message.title,
      body: message.body,
      navigate: `${origin}/host/bookings?filter=pending&booking=bk-2041`,
      tag: message.tag,
      lang: "ja",
      dir: "ltr",
      // The worker gets this as event.notification (mutable: true): where a tap goes, and the count (0 clears the badge).
      data: { url: `${origin}/host/bookings?filter=pending&booking=bk-2041`, badge: 0 },
      icon: `${origin}/host-app/icon-192.png`,
    });
    // Zero clears the badge in the worker; the declarative app_badge sets none.
    expect(message.notification).not.toHaveProperty("app_badge");
    expect(Object.keys(JSON.parse(hostPushTestPayload(origin)).notification).sort()).toEqual(["body", "data", "dir", "icon", "lang", "navigate", "tag", "title"]);
    expect(JSON.parse(hostPushTestPayload(origin)).notification.navigate).toBe(`${origin}/host/settings#settings-device`);
  });

  it("keeps a tap inside the app and the lock screen free of anything the legacy message does not say", () => {
    const origin = "https://experience.example.test";
    const smuggled = { ...event, guestName: "合成 予約者", message: "アレルギーがあります", amount: 12000, url: "/host/messages?thread=t1" } as HostPushEvent;
    const json = hostPushPayload(smuggled, origin);
    expect(json).not.toMatch(/合成 予約者|アレルギー|12000/);
    const navigate = new URL(JSON.parse(json).notification.navigate);
    expect(navigate.origin).toBe(origin);
    expect(navigate.pathname.startsWith("/host/")).toBe(true);
    expect(() => hostPushPayload({ ...event, url: "https://evil.example.test/host/home" }, origin)).toThrow(/under \/host\//);
    expect(Buffer.byteLength(hostPushPayload({ ...event, experienceTitle: "体".repeat(500) }, origin))).toBeLessThanOrEqual(3 * 1024);
  });

  it("leaves out what it does not know, and has a title for every kind", () => {
    expect(JSON.parse(hostPushPayload({ providerId: "p", kind: "LISTING_SUSPENSION", url: "/host/experiences", tag: "listing-1" })).body).toBe("");
    expect(JSON.parse(hostPushPayload({ ...event, startsAt: "not a date", seats: 0 })).body).toBe("Kamakura Community Dinner with Locals");
    expect(Object.keys(HOST_PUSH_TITLES)).toEqual(["NEW_BOOKING", "CANCELLATION", "GUEST_MESSAGE", "DAY_BEFORE_SUMMARY", "NEW_REVIEW", "EMAIL_DELIVERY_FAILED", "LISTING_SUSPENSION", "GOOGLE_CALENDAR_ATTENTION", "ASSIGNMENT_VACATED"]);
  });

  it("says that operations stopped a listing, or cleared it and the OWNER still resumes it, never why (#109)", () => {
    const listing: HostPushEvent = {
      providerId: "sample-provider-kitchen", kind: "LISTING_SUSPENSION", experienceTitle: "Kamakura Community Dinner with Locals",
      listing: { change: "SUSPENDED" }, productId: "sample-product-dinner",
      url: "/host/experiences/sample-product-dinner?providerId=sample-provider-kitchen", tag: "listing-abc",
    };
    const origin = "https://experience.example.test";
    const suspended = JSON.parse(hostPushPayload(listing, origin));
    expect(suspended).toMatchObject({ title: "運営が掲載を停止しました", body: "Kamakura Community Dinner with Locals", tag: "listing-abc" });
    expect(suspended.notification.navigate).toBe(`${origin}/host/experiences/sample-product-dinner?providerId=sample-provider-kitchen`);
    expect(JSON.parse(hostPushPayload({ ...listing, listing: { change: "CLEARED" } }))).toMatchObject({
      title: "運営による停止が解除されました", body: "Kamakura Community Dinner with Locals · オーナーが再公開すると、掲載に戻ります",
    });
    const smuggled = { ...listing, reasonCode: "POLICY_REVIEW", operator: "niho-user-admin-1" } as HostPushEvent;
    expect(hostPushPayload(smuggled)).not.toMatch(/POLICY_REVIEW|niho-user-admin-1|sample-product-dinner"/);
    expect(Buffer.byteLength(hostPushPayload({ ...listing, listing: { change: "CLEARED" }, experienceTitle: "体".repeat(500) }, origin))).toBeLessThanOrEqual(3 * 1024);
  });

  it("carries no names, message text or amounts, even when a caller passes them", () => {
    const smuggled = { ...event, guestName: "合成 予約者", message: "アレルギーがあります", amount: 12000 } as HostPushEvent;
    const json = hostPushPayload(smuggled);
    expect(json).not.toMatch(/合成 予約者|アレルギー|12000|¥/);
  });

  it("names the reservation site and the guest of an OTA booking, never a contact (#194)", () => {
    const ota: HostPushEvent = {
      ...event, kind: "NEW_BOOKING", ota: { site: "GetYourGuide", change: "NEW" }, guestName: "Synthetic Traveler",
      url: "/host/bookings?ota=0b8f5a8e-2c1d-4e7f-9a3b-5c6d7e8f9a0b", tag: "ota-0b8f5a8e-2c1d-4e7f-9a3b-5c6d7e8f9a0b",
    };
    expect(JSON.parse(hostPushPayload(ota))).toMatchObject({
      title: "GetYourGuide で新しい予約", body: "Kamakura Community Dinner with Locals · 10/22（木）18:00 · Synthetic Traveler 様 · 3名",
    });
    const moved = JSON.parse(hostPushPayload({ ...ota, ota: { site: "Jalan", change: "RESCHEDULED", previousStartsAt: "2026-10-20T09:00:00Z" } }));
    expect(moved).toMatchObject({ title: "じゃらん の予約の日時が変わりました", body: "Kamakura Community Dinner with Locals · 10/20（火）18:00 → 10/22（木）18:00 · Synthetic Traveler 様 · 3名" });
    expect(hostPushOtaTitle({ site: "Airbnb", change: "CANCELLED" })).toBe("Airbnb の予約が取り消されました");
    expect(hostPushOtaTitle({ site: "NewSite", change: "NEW" })).toBe("NewSite で新しい予約");
    // Without a name the line is the experience, time and party.
    expect(JSON.parse(hostPushPayload({ ...ota, guestName: undefined })).body).toBe("Kamakura Community Dinner with Locals · 10/22（木）18:00 · 3名");
    const smuggled = { ...ota, guestEmail: "traveler@example.test", phone: "+81 90-0000-0000", amount: 12000 } as HostPushEvent;
    expect(hostPushPayload(smuggled)).not.toMatch(/example\.test|90-0000|12000/);
  });

  it("opens only pages under /host/, and stays within 3 KB", () => {
    for (const url of ["https://evil.example.test/host/home", "//evil.example.test/host/", "/host", "/experiences", "/host/../admin", "/host\\evil"]) {
      expect(() => hostPushPayload({ ...event, url }), url).toThrow(/under \/host\//);
    }
    const long = JSON.parse(hostPushPayload({ ...event, experienceTitle: "体".repeat(500) }));
    expect(long.body.startsWith(`${"体".repeat(79)}…`)).toBe(true);
    // An emoji at the cut is left out whole, never halved.
    const emoji = JSON.parse(hostPushPayload({ ...event, experienceTitle: `${"a".repeat(78)}🍵Tea` }));
    expect(emoji.body.startsWith(`${"a".repeat(78)}…`)).toBe(true);
    expect(Buffer.byteLength(hostPushPayload({ ...event, experienceTitle: "体".repeat(500) }))).toBeLessThanOrEqual(3 * 1024);
  });

  it("sends time-critical kinds at once and lets a summary expire", () => {
    expect(hostPushDelivery("NEW_BOOKING")).toEqual({ urgency: "high", ttlSeconds: 86_400 });
    expect(hostPushDelivery("GUEST_MESSAGE").urgency).toBe("high");
    expect(hostPushDelivery("CANCELLATION").urgency).toBe("high");
    expect(hostPushDelivery("DAY_BEFORE_SUMMARY")).toEqual({ urgency: "normal", ttlSeconds: 43_200 });
    expect(hostPushDelivery("NEW_REVIEW")).toEqual({ urgency: "normal", ttlSeconds: 86_400 });
    expect(hostPushTopic("booking-bk-2041")).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(hostPushTopic("booking-bk-2041")).not.toContain("2041");
    expect(JSON.parse(hostPushTestPayload())).toMatchObject({ v: 1, title: "テスト通知", url: "/host/settings#settings-device" });
  });
});

describe("notifyHostDevices", () => {
  const keys = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  const device = (id: string) => ({ id, endpoint: `https://fcm.googleapis.com/fcm/send/device-${id}`, ...keys });

  function deps(statuses: Record<string, number | Error>, now = Date.UTC(2026, 9, 28)) {
    const log: string[] = [];
    let inFlight = 0;
    let peak = 0;
    const subscriptions: HostPushDeps["subscriptions"] = {
      recipients: vi.fn(async () => Object.keys(statuses).map(device)),
      ownerRecipients: vi.fn(async () => Object.keys(statuses).map(device)),
      personRecipients: vi.fn(async () => Object.keys(statuses).map(device)),
      productRecipients: vi.fn(async () => Object.keys(statuses).map(device)),
      assignmentRecipients: vi.fn(async () => Object.keys(statuses).map(device)),
      recordSent: vi.fn(async (id: string) => { log.push(`sent ${id}`); }),
      recordFailure: vi.fn(async (id: string) => { log.push(`failure ${id}`); }),
      removeById: vi.fn(async (id: string) => { log.push(`removed ${id}`); }),
    };
    const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      const id = String(url).split("device-")[1]!;
      const answer = statuses[id]!;
      if (answer instanceof Error) throw answer;
      expect(new Headers(init?.headers).get("urgency")).toBe("high");
      return new Response(null, { status: answer });
    }) as unknown as typeof globalThis.fetch;
    return { deps: { subscriptions, vapid: { subject: "mailto:host-push@example.test", ...generateVapidKeys() }, fetch, now }, log, peak: () => peak, subscriptions };
  }

  it("sends to the provider's recently seen devices, four at a time, and keeps each result", async () => {
    const run = deps({ 1: 201, 2: 410, 3: 404, 4: 429, 5: 400, 6: new TypeError("offline"), 7: 202 });
    const report = await notifyHostDevices(event, run.deps);
    expect(report).toEqual({ recipients: 7, sent: 2, gone: 2, failed: 3 });
    expect(run.log.sort()).toEqual(["failure 4", "failure 5", "failure 6", "removed 2", "removed 3", "sent 1", "sent 7"]);
    expect(run.peak()).toBeLessThanOrEqual(4);
    expect(run.subscriptions.recipients).toHaveBeenCalledWith("sample-provider-kitchen", new Date(run.deps.now - HOST_PUSH_SEEN_WITHIN_MS));
  });

  it("sends an event about one product to that product's people only (#194)", async () => {
    const run = deps({ 1: 201 });
    expect(await notifyHostDevices({ ...event, productId: "tea" }, run.deps)).toMatchObject({ recipients: 1, sent: 1 });
    expect(run.subscriptions.productRecipients).toHaveBeenCalledWith("sample-provider-kitchen", "tea", new Date(run.deps.now - HOST_PUSH_SEEN_WITHIN_MS));
    expect(run.subscriptions.recipients).not.toHaveBeenCalled();
  });

  it("sends a request that needs an assignee to those who can take the occurrence, not to every member or the product's OWNER list (#535)", async () => {
    const run = deps({ 1: 201 });
    expect(await notifyHostDevices({ ...event, productId: "tea", assignment: { occurrenceId: "occ-1" } }, run.deps)).toMatchObject({ recipients: 1, sent: 1 });
    expect(run.subscriptions.assignmentRecipients).toHaveBeenCalledWith("sample-provider-kitchen", "tea", "occ-1", new Date(run.deps.now - HOST_PUSH_SEEN_WITHIN_MS));
    expect(run.subscriptions.recipients).not.toHaveBeenCalled();
    expect(run.subscriptions.productRecipients).not.toHaveBeenCalled();
  });

  it("sends an operations suspension to the OWNER's devices only (#109)", async () => {
    const run = deps({ 1: 201 });
    // (This sender double answers only high-urgency sends, so the recipients are what is checked here; the kind's own words and urgency are covered above.)
    expect(await notifyHostDevices({ ...event, ownerOnly: true }, run.deps)).toMatchObject({ recipients: 1, sent: 1 });
    expect(run.subscriptions.ownerRecipients).toHaveBeenCalledWith("sample-provider-kitchen", new Date(run.deps.now - HOST_PUSH_SEEN_WITHIN_MS));
    expect(run.subscriptions.recipients).not.toHaveBeenCalled();
    expect(run.subscriptions.productRecipients).not.toHaveBeenCalled();
  });

  it("sends a message addressed to a person to the OWNERs' devices and that person's only (#608)", async () => {
    const run = deps({ 1: 201 });
    await notifyHostDevices({ ...event, question: true, person: { name: "高浜拓也", memberId: "hst_0123456789abcdef0123456789abcdef" } }, run.deps);
    expect(run.subscriptions.personRecipients).toHaveBeenCalledWith("sample-provider-kitchen", "hst_0123456789abcdef0123456789abcdef", new Date(run.deps.now - HOST_PUSH_SEEN_WITHIN_MS));
    expect(run.subscriptions.recipients).not.toHaveBeenCalled();
    expect(run.subscriptions.ownerRecipients).not.toHaveBeenCalled();
    // Once the person's listing is gone: the OWNERs only, and still not everyone.
    await notifyHostDevices({ ...event, question: true, person: { name: "高浜拓也", memberId: null } }, run.deps);
    expect(run.subscriptions.personRecipients).toHaveBeenLastCalledWith("sample-provider-kitchen", null, new Date(run.deps.now - HOST_PUSH_SEEN_WITHIN_MS));
    expect(run.subscriptions.recipients).not.toHaveBeenCalled();
  });

  it("refuses an event that would leave the app before sending anything", async () => {
    const run = deps({ 1: 201 });
    await expect(notifyHostDevices({ ...event, url: "https://evil.example.test/" }, run.deps)).rejects.toThrow();
    expect(run.subscriptions.recipients).not.toHaveBeenCalled();
  });

  it("does nothing without devices, and survives failed bookkeeping", async () => {
    expect(await notifyHostDevices(event, deps({}).deps)).toEqual({ recipients: 0, sent: 0, gone: 0, failed: 0 });
    const run = deps({ 1: 201 });
    vi.mocked(run.subscriptions.recordSent).mockRejectedValueOnce(new Error("db down"));
    expect(await notifyHostDevices(event, run.deps)).toMatchObject({ sent: 1 });
  });
});
