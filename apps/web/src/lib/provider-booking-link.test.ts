import { describe, expect, it } from "vitest";
import { createBookingAttributionStore } from "./booking-attribution";
import { providerBookingLink, providerBookingLinkAvailable } from "./provider-booking-link";

/** 提供者経由の予約リンク (#531 v0): the mark is an existing booking UTM, so it reaches the booking as it is. Synthetic data only. */
const ORIGIN = "https://experience.example";

describe("providerBookingLink", () => {
  it("points at the published language path and uses the fixed provider/referral mark", () => {
    expect(providerBookingLink({ origin: ORIGIN, slug: "ja-first", japaneseOnly: true }))
      .toBe(`${ORIGIN}/ja/experiences/ja-first?utm_source=provider&utm_medium=referral`);
    expect(providerBookingLink({ origin: ORIGIN, slug: "en-first", japaneseOnly: false }))
      .toBe(`${ORIGIN}/experiences/en-first?utm_source=provider&utm_medium=referral`);
  });

  it("is the experience's public page with only the provider/referral mark", () => {
    expect(providerBookingLink({ origin: ORIGIN, slug: "kamakura-community-dinner" }))
      .toBe("https://experience.example/experiences/kamakura-community-dinner?utm_source=provider&utm_medium=referral");
    expect(providerBookingLink({ origin: `${ORIGIN}/host/experiences?x=1`, slug: "tea-1" }))
      .toBe("https://experience.example/experiences/tea-1?utm_source=provider&utm_medium=referral");
  });

  it("refuses an empty slug, an insecure or malformed origin", () => {
    expect(providerBookingLink({ origin: ORIGIN, slug: "" })).toBeNull();
    expect(providerBookingLink({ origin: "http://experience.example", slug: "tea" })).toBeNull();
    expect(providerBookingLink({ origin: "not a url", slug: "tea" })).toBeNull();
    expect(providerBookingLink({ origin: "http://localhost:3000", slug: "tea" })).toBe("http://localhost:3000/experiences/tea?utm_source=provider&utm_medium=referral");
  });

  it("keeps the slug in one path segment and adds no name, address or phone", () => {
    const link = providerBookingLink({ origin: ORIGIN, slug: "a/b?c=d#e" })!;
    const url = new URL(link);
    expect(url.pathname).toBe("/experiences/a%2Fb%3Fc%3Dd%23e");
    expect([...url.searchParams.keys()]).toEqual(["utm_source", "utm_medium"]);
    expect(url.hash).toBe("");
  });

  it("is captured as provider/referral and remains unknown under Do Not Track", () => {
    const url = new URL(providerBookingLink({ origin: ORIGIN, slug: "tea" })!);
    const store = createBookingAttributionStore();
    store.capture(url.search, "0");
    expect(store.read("0")).toEqual({ utmSource: "provider", utmMedium: "referral" });
    store.capture("?utm_source=niho_instagram", "0");
    expect(store.read("0")).toEqual({ utmSource: "provider", utmMedium: "referral" });
    const unknown = createBookingAttributionStore();
    unknown.capture(url.search, "1");
    expect(unknown.read("1")).toEqual({});
  });
});

describe("providerBookingLinkAvailable", () => {
  it("is offered only while the saved draft is the live page, so a pending slug change never hands out a dead link", () => {
    expect(providerBookingLinkAvailable({ status: "PUBLISHED", publicationNeedsUpdate: false })).toBe(true);
    // Published, but a changed draft waits for the publication conditions: the live page keeps its old address.
    expect(providerBookingLinkAvailable({ status: "PUBLISHED", publicationNeedsUpdate: true })).toBe(false);
    for (const status of ["DRAFT", "STOPPED", "RESTART_REQUIRED", "SUSPENDED"]) {
      expect(providerBookingLinkAvailable({ status, publicationNeedsUpdate: false })).toBe(false);
    }
  });
});
