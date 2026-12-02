import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * `GET /host/api/products/{id}/page-view` (#840): the page a traveller sees, for the host's editor. Read only, any member, assembled by the public
 * page's own functions. Synthetic data; the store and the page's reads are stood in for (they have their own tests).
 */
const mocks = vi.hoisted(() => ({
  config: { experienceHostPublicationApiEnabled: true } as Record<string, unknown>,
  boundary: vi.fn(),
  mutationAllowed: vi.fn(),
  getHostPageView: vi.fn(),
  experienceFor: vi.fn(),
  reads: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: mocks.config }));
vi.mock("@/lib/host/server", () => ({ noStoreJson: (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } }) }));
vi.mock("./publication-host-boundary", () => ({ publicationHostBoundary: mocks.boundary, publicationHostMutationAllowed: mocks.mutationAllowed }));
vi.mock("./store-server", () => ({ experiencePublicationRepository: () => ({ getHostPageView: mocks.getHostPageView }) }));
vi.mock("./site-publications", () => ({
  sitePublicExperienceFor: mocks.experienceFor,
  sitePublicationHasLocale: (publication: { japanese: unknown; japaneseOnly: boolean }, locale: string) => (locale === "ja" ? publication.japanese !== null : !publication.japaneseOnly),
}));
vi.mock("./site-publication-reads", () => ({
  NO_GUIDES: { guides: [], draftSlugs: [] },
  loadSitePublicationReads: mocks.reads,
  sitePublicationSettings: () => ({ siteUrl: "https://experience.example.test" }),
}));
vi.mock("@niho-experience/experience-payments", () => ({ retrievePlatformAccount: vi.fn() }));
vi.mock("@/lib/translation/anthropic", () => ({ anthropicTranslator: () => vi.fn() }));
vi.mock("./public-media-storage", () => ({ experiencePublicMediaStorage: () => null }));
vi.mock("@/lib/guide-cover-image", () => ({ GuideCoverImageError: class extends Error {}, processGuideCoverImage: vi.fn(), readGuideCoverInput: vi.fn() }));

import { GET as readPageView } from "@/app/(host)/host/api/products/[productId]/page-view/route";

const actor = { providerId: "provider-private", actorId: "hst_" + "1".repeat(32) };
const PHOTO = "00000000-0000-4000-8000-000000000001";
const publication = {
  slug: "view-walk", publicTitle: "View walk", japanese: { title: "見え方の散歩" }, japaneseOnly: false, bookingAvailable: false,
  photos: [{ src: `/api/public/experience-media/${PHOTO}`, alt: "Photo", altJa: "写真", publicCredit: null }],
  providerPhoto: { src: "/api/public/experience-provider-media/00000000-0000-4000-8000-000000000009", alt: "Host", altJa: "ホスト", publicCredit: null },
  businessLogo: null,
};
const context = { params: Promise.resolve({ productId: "walk" }) };
const request = (query: string) => new Request(`https://experience.example.test/host/api/products/walk/page-view${query}`, { headers: { origin: "https://experience.example.test", "sec-fetch-site": "same-origin" } });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.experienceHostPublicationApiEnabled = true;
  mocks.boundary.mockResolvedValue({ ok: true, value: { actor, provider: null, readiness: null } });
  mocks.mutationAllowed.mockReturnValue(true);
  mocks.getHostPageView.mockResolvedValue(publication);
  mocks.experienceFor.mockImplementation(async (value: unknown) => ({ publication: value, saleTerms: null, sellerDisclosure: null, hostBio: null, memberProfiles: [] }));
  mocks.reads.mockResolvedValue({ reviews: null, nextDates: [], leadHours: null, relatedGuides: { guides: [{ slug: "long-guide" }], draftSlugs: [] }, relatedCards: [], classification: null });
});

describe("the page the host's editor shows (#840)", () => {
  it("reads the public version for a member, assembled by the public page's functions, with no guides", async () => {
    const response = await readPageView(request("?locale=en&source=published"), context);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    // Any member reads it: the boundary is asked for a read, with no sale side.
    expect(mocks.boundary).toHaveBeenCalledWith("READ", { providerId: null, sales: "none" });
    expect(mocks.getHostPageView).toHaveBeenCalledWith(actor, "walk", "published");
    expect(mocks.experienceFor).toHaveBeenCalledWith(publication, "en");
    const body = await response.json() as { view: { item: { publication: typeof publication }; reads: { relatedGuides: { guides: unknown[] } }; settings: unknown } };
    // The public version's photos stay the public ones.
    expect(body.view.item.publication.photos[0]!.src).toBe(`/api/public/experience-media/${PHOTO}`);
    expect(body.view.reads.relatedGuides.guides).toEqual([]);
    expect(body.view.settings).toEqual({ siteUrl: "https://experience.example.test" });
  });

  it("draws the draft with the host's own media routes (its photos are not public yet)", async () => {
    const response = await readPageView(request("?locale=ja&source=draft&providerId=provider-private"), context);
    expect(response.status).toBe(200);
    expect(mocks.getHostPageView).toHaveBeenCalledWith(actor, "walk", "draft");
    const body = await response.json() as { view: { item: { publication: typeof publication } } };
    expect(body.view.item.publication.photos[0]!.src).toBe(`/host/api/products/walk/media/${PHOTO}?providerId=provider-private`);
    expect(body.view.item.publication.providerPhoto!.src).toBe("/host/api/provider-media/00000000-0000-4000-8000-000000000009?providerId=provider-private");
  });

  it("says when there is no page, or no page in this language, without assembling anything", async () => {
    mocks.getHostPageView.mockResolvedValueOnce(null);
    expect(await (await readPageView(request("?locale=en&source=published"), context)).json()).toEqual({ view: null, reason: "NONE" });
    mocks.getHostPageView.mockResolvedValueOnce({ ...publication, japanese: null });
    expect(await (await readPageView(request("?locale=ja&source=draft"), context)).json()).toEqual({ view: null, reason: "LANGUAGE" });
    mocks.getHostPageView.mockResolvedValueOnce({ ...publication, japaneseOnly: true });
    expect(await (await readPageView(request("?locale=en&source=draft"), context)).json()).toEqual({ view: null, reason: "LANGUAGE" });
    expect(mocks.experienceFor).not.toHaveBeenCalled();
    expect(mocks.reads).not.toHaveBeenCalled();
  });

  it("refuses anything but one language and one source, and other parameters", async () => {
    for (const query of ["", "?locale=fr&source=draft", "?locale=en&source=preview", "?locale=en&locale=ja&source=draft", "?locale=en&source=draft&extra=1"]) {
      expect((await readPageView(request(query), context)).status, query).toBe(400);
    }
    expect(mocks.getHostPageView).not.toHaveBeenCalled();
  });

  it("is not there when the host publication API is off, and refuses a cross-site request", async () => {
    mocks.config.experienceHostPublicationApiEnabled = false;
    expect((await readPageView(request("?locale=en&source=draft"), context)).status).toBe(404);
    mocks.config.experienceHostPublicationApiEnabled = true;
    mocks.mutationAllowed.mockReturnValueOnce(false);
    expect((await readPageView(request("?locale=en&source=draft"), context)).status).toBe(403);
  });
});
