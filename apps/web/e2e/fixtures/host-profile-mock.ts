import type { Page, Route } from "@playwright/test";

/*
 * A synthetic server for the host profile screen (#835): the four APIs the screen reads and writes, kept in memory, with
 * the calls recorded so a test can say what was sent. `fail` makes the next call of that name fail once.
 */
export const ORIGIN = "https://host-settings.example.test";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const CONSENT = "host-bio-save-publishes-v2";
const NAME_CONSENT = "public-profile-v1";

type Asset = { id: string; placement: "PROVIDER_PHOTO" | "BUSINESS_LOGO"; width: number; height: number; byteSize: number; altText: string; altTextJa: string; publicCredit: string | null; previewUrl: string };
export type Fail = "network" | 500 | 409 | 401;

export function mediaAsset(id: string, placement: Asset["placement"]): Asset {
  return { id, placement, width: 200, height: 200, byteSize: 40, altText: "alt", altTextJa: "説明", publicCredit: "撮影者", previewUrl: `/host/api/provider-media/${id}?providerId=provider-a` };
}

export function memberDraft(over: Record<string, unknown> = {}) {
  return {
    name: "合成の本人", ja: { role: "案内役", area: "鎌倉", quote: "合成のひとこと", intro: "合成の紹介です。" }, en: null,
    version: 1, photo: { assetId: "sample-photo", alt: "合成の本人の写真", credit: "撮影者" }, photoReady: true,
    updatedBy: { kind: "MEMBER", id: "sample-member", at: "2026-01-01T00:00:00Z" }, pendingConsent: null, ...over,
  };
}

export function createMock(page: Page, initial: {
  name?: Record<string, unknown>; bio?: Record<string, unknown>; assets?: Asset[]; member?: Record<string, unknown>;
} = {}) {
  const state = {
    name: { version: 2, publicDisplayName: "合成のホスト", publicDisplayNameEn: null, providerKind: "BUSINESS", ...initial.name } as Record<string, unknown>,
    bio: { version: 1, bioJa: "公開中の合成紹介", bioEn: null, englishConfirmed: false, consentVersion: CONSENT, updatedAtUtc: "2026-01-01T00:00:00.000Z", ...initial.bio } as Record<string, unknown>,
    media: { version: 1, assets: initial.assets ?? [] } as { version: number; assets: Asset[] },
    member: { draft: null as Record<string, unknown> | null, publication: null as Record<string, unknown> | null, proxyPermission: null, ...initial.member } as Record<string, unknown>,
    translationFails: false,
    fail: {} as Record<string, Fail | undefined>,
    /** After a failed (network/500) PUT, did the server keep the change? */
    keepOnFail: false,
  };
  const calls: string[] = [];
  const bodies: Record<string, unknown[]> = {};
  const uploads: Array<Record<string, string>> = [];
  const record = (key: string, body: unknown) => { calls.push(key); (bodies[key] ??= []).push(body); };
  const failure = async (key: string, route: Route): Promise<boolean> => {
    const mode = state.fail[key];
    if (!mode) return false;
    state.fail[key] = undefined;
    if (mode === "network") await route.abort("failed");
    else await route.fulfill({ status: mode, json: { error: { code: mode === 409 ? "VERSION_CONFLICT" : "UNAVAILABLE" } } });
    return true;
  };
  const publication = (version: number) => ({ id: "pub-1", version, visible: true, name: String((state.member.draft as { name?: string } | null)?.name ?? ""), english: false });

  async function install() {
    await page.route(`${ORIGIN}/host/api/public-name**`, async (route) => {
      const request = route.request();
      if (request.method() === "GET") {
        if (await failure("GET public-name", route)) return;
        return route.fulfill({ json: { publicName: state.name, consentVersion: NAME_CONSENT } });
      }
      const body = request.postDataJSON() as Record<string, unknown>;
      record("PUT public-name", body);
      const keep = () => { state.name = { ...state.name, publicDisplayName: body.publicDisplayName, publicDisplayNameEn: body.publicDisplayNameEn, providerKind: body.providerKind ?? state.name.providerKind, version: Number(state.name.version) + 1 }; };
      if (state.fail["PUT public-name"] && state.keepOnFail) keep();
      if (await failure("PUT public-name", route)) return;
      keep();
      return route.fulfill({ json: { publicName: state.name, consentVersion: NAME_CONSENT } });
    });
    await page.route(`${ORIGIN}/host/api/host-bio/translation**`, async (route) => {
      record("POST host-bio/translation", route.request().postDataJSON());
      if (state.translationFails) return route.fulfill({ status: 503, json: { error: { code: "TRANSLATION_UNAVAILABLE" } } });
      return route.fulfill({ json: { bioEn: "Translated bio" } });
    });
    await page.route(`${ORIGIN}/host/api/host-bio?**`, async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: { hostBio: state.bio, consentVersion: CONSENT } });
      const body = request.postDataJSON() as Record<string, unknown>;
      record(`${request.method()} host-bio`, body);
      if (request.method() === "DELETE") {
        state.bio = { version: 0, bioJa: null, bioEn: null, englishConfirmed: false, consentVersion: null, updatedAtUtc: null };
      } else {
        state.bio = { version: Number(state.bio.version) + 1, bioJa: String(body.bioJa).trim(), bioEn: body.bioEn ? String(body.bioEn).trim() : null, englishConfirmed: Boolean(body.bioEn), consentVersion: CONSENT, updatedAtUtc: "2026-01-02T00:00:00.000Z" };
      }
      return route.fulfill({ json: { hostBio: state.bio } });
    });
    await page.route(`${ORIGIN}/host/api/provider-media**`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "GET" && url.pathname !== "/host/api/provider-media") return route.fulfill({ contentType: "image/png", body: PNG });
      if (request.method() === "GET") return route.fulfill({ json: { providerMedia: state.media } });
      if (request.method() === "POST") {
        const headers = request.headers();
        uploads.push(headers);
        record("POST provider-media/upload", { bytes: request.postDataBuffer()?.length ?? 0 });
        if (await failure("POST provider-media/upload", route)) return;
        const placement = headers["x-experience-media-placement"] as Asset["placement"];
        state.media = { version: state.media.version + 1, assets: [...state.media.assets.filter((asset) => asset.placement !== placement), mediaAsset(`new-${state.media.version + 1}`, placement)] };
        return route.fulfill({ status: 201, json: { providerMedia: state.media } });
      }
      if (request.method() === "PUT") {
        const body = request.postDataJSON() as { media: Array<Partial<Asset> & { id: string }> };
        record("PUT provider-media", body);
        state.media = { version: state.media.version + 1, assets: state.media.assets.map((asset) => ({ ...asset, ...body.media.find((item) => item.id === asset.id) })) };
        return route.fulfill({ json: { providerMedia: state.media } });
      }
      const id = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
      record(`DELETE provider-media/${id}`, request.postDataJSON());
      state.media = { version: state.media.version + 1, assets: state.media.assets.filter((asset) => asset.id !== id) };
      return route.fulfill({ json: { providerMedia: state.media } });
    });
    await page.route(`${ORIGIN}/host/api/member-profiles/provider-a/photo**`, async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ contentType: "image/png", body: PNG });
      record("POST member-profiles/photo", request.headers());
      if (await failure("POST member-profiles/photo", route)) return;
      const draft = state.member.draft as { version: number };
      state.member = { ...state.member, draft: memberDraft({ ...draft, version: draft.version + 1, photo: { assetId: "new-photo", alt: "合成の本人の写真", credit: null }, photoReady: true }) };
      if (request.headers()["x-experience-profile-publish"] === "true") state.member.publication = publication(draft.version + 1);
      return route.fulfill({ status: 201, json: state.member });
    });
    await page.route(`${ORIGIN}/host/api/member-profiles/provider-a`, async (route) => {
      const request = route.request();
      if (request.method() === "GET") {
        if (await failure("GET member-profiles", route)) return;
        return route.fulfill({ json: state.member });
      }
      const body = request.postDataJSON() as { name: string; ja: Record<string, string | null>; en: Record<string, string | null> | null; photo: { assetId: string; alt: string; credit: string | null } | null; publish?: boolean; action?: string };
      if (request.method() === "PUT") {
        record("PUT member-profiles", body);
        const apply = () => {
          const draft = state.member.draft as { version: number } | null;
          const version = (draft?.version ?? 0) + 1;
          state.member = { ...state.member, draft: memberDraft({ name: body.name, ja: body.ja, en: body.en, photo: body.photo ? { assetId: body.photo.assetId, alt: body.photo.alt, credit: body.photo.credit } : null, version }) };
          if (body.publish) state.member.publication = publication(version);
        };
        if (state.fail["PUT member-profiles"] && state.keepOnFail) apply();
        if (await failure("PUT member-profiles", route)) return;
        apply();
        return route.fulfill({ json: state.member });
      }
      record(`POST member-profiles ${body.action}`, body);
      if (body.action === "translation") {
        return route.fulfill({ json: { en: { role: body.ja.role ? "Guide" : null, area: null, quote: null, intro: body.ja.intro ? "Translated intro" : null } } });
      }
      const draft = state.member.draft as { version: number };
      if (body.action === "publish") state.member = { ...state.member, publication: publication(draft.version) };
      if (body.action === "withdraw") state.member = { ...state.member, publication: null };
      if (body.action === "proxyPermission") state.member = { ...state.member, proxyPermission: null };
      return route.fulfill({ json: state.member });
    });
  }
  return { state, calls, bodies, uploads, install };
}
