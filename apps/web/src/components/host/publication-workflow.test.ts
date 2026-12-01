import { describe, expect, it } from "vitest";
import { publicationBlockerDestination, publicationCanPublish, publicationNextAction } from "./publication-workflow";

describe("host publication next action", () => {
  it("guides a saved new product through schedule, pricing, content and publish", () => {
    expect(publicationNextAction({ dirty: false, blockers: ["SCHEDULE_REQUIRED", "PRICE_REQUIRED"], published: false })).toBe("SCHEDULE");
    expect(publicationNextAction({ dirty: false, blockers: ["PRICE_REQUIRED", "MANUSCRIPT_REQUIRED"], published: false })).toBe("PRICING");
    expect(publicationNextAction({ dirty: false, blockers: ["MANUSCRIPT_REQUIRED"], published: false })).toBe("MANUSCRIPT");
    expect(publicationNextAction({ dirty: false, blockers: [], published: false })).toBe("PUBLISH");
  });

  it("never presents publish as available for unsaved, blocked, or suspended state", () => {
    expect(publicationCanPublish({ dirty: true, blockers: [], suspended: false })).toBe(false);
    expect(publicationCanPublish({ dirty: false, blockers: ["PHOTOS_REQUIRED"], suspended: false })).toBe(false);
    expect(publicationCanPublish({ dirty: false, blockers: [], suspended: true })).toBe(false);
    expect(publicationCanPublish({ dirty: false, blockers: [], suspended: false })).toBe(true);
  });

  it("takes the OWNER to support/fee consent before offering publication", () => {
    expect(publicationNextAction({ dirty: false, blockers: ["SUPPORT_CONSENT_REQUIRED"], published: false })).toBe("SUPPORT");
    expect(publicationCanPublish({ dirty: false, blockers: ["SUPPORT_CONSENT_REQUIRED"], suspended: false })).toBe(false);
  });

  it("guides current-account consent without bypassing saved-content or support requirements", () => {
    const blockers = ["PAYMENT_REUSE_CONSENT_REQUIRED"];
    expect(publicationNextAction({ dirty: false, blockers, published: false })).toBe("PAYMENT_CONSENT");
    expect(publicationNextAction({ dirty: true, blockers, published: false })).toBe("SAVE");
    expect(publicationNextAction({ dirty: false, blockers: [...blockers, "SCHEDULE_REQUIRED"], published: false })).toBe("SCHEDULE");
    expect(publicationNextAction({ dirty: false, blockers: [...blockers, "SUPPORT_CONSENT_REQUIRED"], published: false })).toBe("SUPPORT");
    expect(publicationCanPublish({ dirty: false, blockers, suspended: false })).toBe(false);
  });
});

describe("publication blocker destination", () => {
  it("sends both reasons for not having chosen how to sell to 編集 › 販売プラン (#891)", () => {
    expect(publicationBlockerDestination("SELLER_REQUIRED")).toEqual({ kind: "item", item: "sales" });
    expect(publicationBlockerDestination("SALES_PLAN_REQUIRED")).toEqual({ kind: "item", item: "sales" });
  });

  it("sends each blocker to the place that fixes it", () => {
    expect(publicationBlockerDestination("SCHEDULE_REQUIRED")).toEqual({ kind: "calendar" });
    expect(publicationBlockerDestination("PRICE_REQUIRED")).toEqual({ kind: "item", item: "price" });
    expect(publicationBlockerDestination("CANCELLATION_TERMS_REQUIRED")).toEqual({ kind: "item", item: "cancellation" });
    for (const blocker of ["MANUSCRIPT_REQUIRED", "PUBLIC_CONTENT_INVALID"]) expect(publicationBlockerDestination(blocker)).toEqual({ kind: "item", item: "description" });
    expect(publicationBlockerDestination("PHOTOS_REQUIRED")).toEqual({ kind: "item", item: "photos" });
    expect(publicationBlockerDestination("MANUSCRIPT_REQUIRED", { manuscript: "lead" })).toEqual({ kind: "item", item: "lead" });
    expect(publicationBlockerDestination("CANCELLATION_TERMS_REQUIRED", { firstCancellationNeedsParty: true })).toEqual({ kind: "item", item: "party" });
    expect(publicationBlockerDestination("SLUG_IN_USE")).toEqual({ kind: "item", item: "address" });
    expect(publicationBlockerDestination("NOTIFICATION_ADDRESS_REQUIRED")).toEqual({ kind: "href", href: "/host/account#account-notification" });
    expect(publicationBlockerDestination("SUPPORT_CONSENT_REQUIRED")).toEqual({ kind: "href", href: "/host/settings#settings-support" });
    expect(publicationBlockerDestination("PAYMENT_REUSE_CONSENT_REQUIRED")).toEqual({ kind: "payment-consent" });
  });

  it("has no destination for the rest", () => {
    for (const blocker of ["CONNECT_NOT_READY", "FEE_SETTINGS_REQUIRED", "OPERATIONS_SUSPENDED", "UNKNOWN"]) expect(publicationBlockerDestination(blocker)).toBeNull();
  });
});
