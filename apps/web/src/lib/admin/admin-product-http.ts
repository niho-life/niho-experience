import "server-only";
import { createHash, randomUUID } from "node:crypto";
import {
  DomainValidationError,
  assertLocalDate,
  expandOccurrences,
  localDateDistance,
  parseScheduleRule,
  type ScheduleRule,
} from "@niho-experience/experience-domain";
import { retrieveConnectedAccount, retrievePlatformAccount } from "@niho-experience/experience-payments";
import {
  ExperiencePublicationBlockedError,
  StoreAccessDeniedError,
  StoreConflictError,
  StoreNotFoundError,
  StoreValidationError,
  validSaleTerms,
  type ExperienceHostMediaAssetInput,
  type ExperienceHostMediaSelectionInput,
  type ExperienceHostProviderMediaAssetInput,
  type ExperienceAdminProviderPublicProfileInput,
  type ExperiencePublicationDraftCreateInput,
  type ExperiencePublicationDraftInput,
  type JsonValue,
  type ProductSaleTermsInput,
  type PublicationAdminDraftActor,
} from "@niho-experience/experience-store";
import { GuideCoverImageError, processGuideCoverImage, readGuideCoverInput } from "@/lib/guide-cover-image";
import { experiencePublicMediaStorage } from "@/lib/experience/public-media-storage";
import { experiencePublicationRepository, experienceStore, managedExperienceSalesRepository } from "@/lib/experience/store-server";
import { ResponseBodyTooLarge, readBoundedJson } from "@/lib/read-bounded-json";
import { config } from "@/lib/config";
import {
  adminJson as baseAdminJson,
  adminMutationAllowed,
  clearAdminHttpSessionCookie,
  isAdminHttp,
  loadAdminHttpSession,
} from "./server";

type RecordValue = Record<string, unknown>;
type Revision = { readonly draft: number; readonly state: number | null; readonly saleTerms: number | null };
type ProductContext = { params: Promise<{ providerId: string; productId: string }> };
type ProviderContext = { params: Promise<{ providerId: string }> };
type AssetContext = { params: Promise<{ providerId: string; productId: string; assetId: string }> };
type ProviderAssetContext = { params: Promise<{ providerId: string; assetId: string }> };
type ProductDraftBody = {
  readonly slug: string;
  readonly publicTitle: string;
  readonly content: Readonly<Record<string, JsonValue>>;
  readonly currency: string;
  readonly unitAmount: number;
  readonly managedSales?: {
    readonly enabled: true;
    readonly acceptanceMode?: "INSTANT" | "APPROVAL";
    readonly privateGroup?: boolean;
    readonly sellerConfirmationMethod: "WRITTEN";
  };
};

const BODY_LIMIT = 256 * 1024;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,255}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const PROVIDER_PUBLIC_PROFILE_CONSENT_VERSION = "provider-public-profile-v1";
const TERMS_KEYS = [
  "offerPrices", "childPricing", "minimumParticipants", "minimumChargeableParticipants", "maxPartySize",
  "cancellationPolicy", "cancellationWindowMinutesBeforeStart", "cancellationRefundBasisPoints",
  "minimumAttendance", "bookingQuestions", "conditionsVersion",
] as const;

function managedServerSettings() {
  if (process.env.EXPERIENCE_MANAGED_SALES_ENABLED !== "true") return null;
  // NIHOサポート 15% (#507): while that staging-only gate is on, no new 20% product is created (the plan it replaces). Existing 20% history stays.
  if (process.env.EXPERIENCE_NIHO_SUPPORT_SALES_ENABLED === "true") return null;
  if (!process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY?.trim()
    || !process.env.EXPERIENCE_STRIPE_PLATFORM_WEBHOOK_SECRET?.trim()) return null;
  const legalSellerName = process.env.EXPERIENCE_MANAGED_LEGAL_SELLER_NAME?.trim() ?? "";
  const commercialTransactionsUrl = process.env.EXPERIENCE_MANAGED_COMMERCIAL_TRANSACTIONS_URL?.trim() ?? "";
  const sellerNihoAccountRef = process.env.EXPERIENCE_MANAGED_SELLER_NIHO_ACCOUNT_REF?.trim() ?? "";
  const platformAccountId = process.env.EXPERIENCE_MANAGED_PLATFORM_ACCOUNT_ID?.trim() ?? "";
  const agreementVersion = process.env.EXPERIENCE_MANAGED_AGREEMENT_VERSION?.trim() ?? "";
  if (!legalSellerName || legalSellerName.length > 300 || !commercialTransactionsUrl.startsWith("https://")
    || !ID.test(sellerNihoAccountRef)
    || !/^acct_[A-Za-z0-9]{8,}$/.test(platformAccountId) || !/^[\x21-\x7e]{1,160}$/.test(agreementVersion)
  ) return null;
  return { seller: { legalSellerName, commercialTransactionsUrl, sellerNihoAccountRef, platformAccountId }, agreementVersion };
}

function managedDraftSettings(input: ProductDraftBody["managedSales"]) {
  if (!input?.enabled) return null;
  const server = managedServerSettings();
  if (!server) return null;
  return { ...server, agreementConfirmedAtUtc: new Date().toISOString(),
    agreementConfirmationMethod: input.sellerConfirmationMethod,
    privateGroup: input.privateGroup, pilotApproved: true as const,
    acceptanceMode: input.acceptanceMode ?? "INSTANT" };
}

function adminJson(body: unknown, status = 200): ReturnType<typeof baseAdminJson> {
  const response = baseAdminJson(body, status);
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("x-robots-tag", "noindex, nofollow");
  return response;
}

function isRecord(value: unknown): value is RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value: RecordValue, allowed: readonly string[], required: readonly string[] = allowed): boolean {
  return Object.keys(value).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(value, key));
}

function validDraft(value: unknown): value is ProductDraftBody {
  return isRecord(value) && exactKeys(value, ["slug", "publicTitle", "content", "currency", "unitAmount", "managedSales"], ["slug", "publicTitle", "content", "currency", "unitAmount"])
    && typeof value.slug === "string" && value.slug.length >= 1 && value.slug.length <= 160
    && typeof value.publicTitle === "string" && value.publicTitle.length >= 1 && value.publicTitle.length <= 300
    && isRecord(value.content) && value.currency === "JPY"
    // 日本語のみで公開する商品（#59）は、日本語サイトが有効な環境でだけ保存できる。
    && (value.content.japaneseOnly !== true || config.japaneseSiteEnabled)
    && typeof value.unitAmount === "number" && Number.isSafeInteger(value.unitAmount)
    && (value.unitAmount === 0 || value.unitAmount >= 50)
    && (value.managedSales === undefined || (isRecord(value.managedSales)
      && exactKeys(value.managedSales, ["enabled", "acceptanceMode", "privateGroup", "sellerConfirmationMethod"],
        ["enabled", "sellerConfirmationMethod"])
      && value.managedSales.enabled === true
      && (value.managedSales.acceptanceMode === undefined || value.managedSales.acceptanceMode === "INSTANT" || value.managedSales.acceptanceMode === "APPROVAL")
      && (value.managedSales.privateGroup === undefined || typeof value.managedSales.privateGroup === "boolean")
      && value.managedSales.sellerConfirmationMethod === "WRITTEN"));
}

function validProviderProfile(value: unknown): value is ExperienceAdminProviderPublicProfileInput & { readonly consentConfirmed: true } {
  return isRecord(value)
    && exactKeys(value, ["publicDisplayName", "publicDisplayNameEn", "providerKind", "consentVersion", "consentConfirmed"], ["publicDisplayName", "providerKind", "consentVersion", "consentConfirmed"])
    && typeof value.publicDisplayName === "string" && value.publicDisplayName.length >= 1 && value.publicDisplayName.length <= 300
    && value.publicDisplayName === value.publicDisplayName.trim() && !/[\u0000-\u001f\u007f]/.test(value.publicDisplayName)
    // The English public name (#587): absent leaves it as it is; null or an empty string clears it; same rules as the name.
    && (value.publicDisplayNameEn === undefined || value.publicDisplayNameEn === null || (typeof value.publicDisplayNameEn === "string"
      && value.publicDisplayNameEn.length <= 300 && value.publicDisplayNameEn === value.publicDisplayNameEn.trim() && !/[\u0000-\u001f\u007f]/.test(value.publicDisplayNameEn)))
    && (value.providerKind === null || value.providerKind === "PERSON" || value.providerKind === "BUSINESS")
    && value.consentVersion === PROVIDER_PUBLIC_PROFILE_CONSENT_VERSION
    && value.consentConfirmed === true;
}

function validSaleTermsShape(value: unknown): value is ProductSaleTermsInput {
  if (!isRecord(value) || !exactKeys(value, TERMS_KEYS, [
    "childPricing", "minimumParticipants", "maxPartySize", "cancellationPolicy", "bookingQuestions", "conditionsVersion",
  ])) return false;
  if (value.childPricing !== null && (!isRecord(value.childPricing)
    || !exactKeys(value.childPricing, ["priceYen", "minAge", "maxAge", "adultRequired"]))) return false;
  if (value.offerPrices !== undefined && value.offerPrices !== null) {
    if (!Array.isArray(value.offerPrices)) return false;
    for (const price of value.offerPrices) if (!isRecord(price) || !exactKeys(price, ["offerId", "adultPriceYen"])) return false;
  }
  if (!Array.isArray(value.bookingQuestions)) return false;
  for (const question of value.bookingQuestions) {
    if (!isRecord(question) || !exactKeys(question, ["id", "prompt", "description", "inputType", "required", "options"])
      || !Array.isArray(question.options)) return false;
    for (const option of question.options) if (!isRecord(option) || !exactKeys(option, ["id", "label"])) return false;
  }
  return value.conditionsVersion === null;
}

function encodeRevision(value: Revision): string {
  return Buffer.from(`1:${value.draft}:${value.state ?? 0}:${value.saleTerms ?? 0}`).toString("base64url");
}

function decodeRevision(value: unknown): Revision | null {
  if (typeof value !== "string" || value.length > 64 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    if (Buffer.from(decoded).toString("base64url") !== value) return null;
    const parts = decoded.split(":");
    if (parts.length !== 4 || parts[0] !== "1" || !parts.slice(1).every((part) => /^(?:0|[1-9][0-9]{0,14})$/.test(part))) return null;
    const draft = Number(parts[1]);
    const state = Number(parts[2]);
    const saleTerms = Number(parts[3]);
    if (!Number.isSafeInteger(draft) || draft < 1 || !Number.isSafeInteger(state) || !Number.isSafeInteger(saleTerms)) return null;
    return { draft, state: state === 0 ? null : state, saleTerms: saleTerms === 0 ? null : saleTerms };
  } catch { return null; }
}

function decodeBase64UrlHeader(value: string | null): string | null {
  if (value === null || value.length < 1 || value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.toString("base64url") !== value) return null;
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch { return null; }
}

async function parseJson(request: Request): Promise<RecordValue | Response> {
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  try {
    const value: unknown = await readBoundedJson(request, BODY_LIMIT, { fatalUtf8: true });
    return isRecord(value) ? value : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  } catch (error) {
    return adminJson({ error: { code: "INVALID_INPUT" } }, error instanceof ResponseBodyTooLarge ? 413 : 400);
  }
}

function mapStoreError(error: unknown): Response {
  if (error instanceof ExperiencePublicationBlockedError) return adminJson({ error: { code: "PUBLICATION_BLOCKED", blockers: error.blockers } }, 422);
  if (error instanceof DomainValidationError) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  if (error instanceof StoreAccessDeniedError) return adminJson({ error: { code: "FORBIDDEN" } }, 403);
  if (error instanceof StoreNotFoundError) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  if (error instanceof StoreConflictError) return adminJson({ error: { code: "VERSION_CONFLICT" } }, 409);
  if (error instanceof StoreValidationError) return adminJson({ error: { code: "INVALID_INPUT" } }, 422);
  return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
}

async function authorize(request: Request, mutation = false): Promise<
  { readonly ok: true; readonly actor: PublicationAdminDraftActor }
  | { readonly ok: false; readonly response: Response }
> {
  if (!isAdminHttp() || !config.experienceHostPublicationApiEnabled) return { ok: false, response: adminJson({ error: { code: "NOT_FOUND" } }, 404) };
  const load = await loadAdminHttpSession();
  if (load.status === "ok") {
    if (mutation && !adminMutationAllowed(request)) return { ok: false, response: adminJson({ error: { code: "FORBIDDEN" } }, 403) };
    return { ok: true, actor: { nihoUserId: load.actor.id } };
  }
  if (load.status === "error") return { ok: false, response: adminJson({ error: { code: "UNAVAILABLE" } }, 503) };
  const response = adminJson({ error: { code: load.status === "refresh" ? "SESSION_REFRESH_REQUIRED" : "SESSION_ENDED" } }, 401);
  if (load.status === "rejected") clearAdminHttpSessionCookie(response);
  return { ok: false, response };
}

async function productDto(actor: PublicationAdminDraftActor, providerId: string, productId: string) {
  const repository = experiencePublicationRepository();
  if (!repository) throw new Error("store unavailable");
  const [product, terms, media, offers, publication, salesPlan] = await Promise.all([
    repository.getAdminDraftProduct(actor, providerId, productId),
    repository.getAdminDraftSaleTerms(actor, providerId, productId),
    repository.listAdminDraftMedia(actor, providerId, productId),
    repository.listAdminDraftSaleOffers(actor, providerId, productId),
    repository.getAdminDraftPublicationStatus(actor, providerId, productId, config.experiencePublicationConsentVersion, config.experiencePayoutAccountConsentVersion),
    managedExperienceSalesRepository()?.get(providerId, productId) ?? null,
  ]);
  if (product.version !== publication.draftVersion
    || terms.draftVersion !== publication.draftVersion
    || (terms.saleTerms?.version ?? null) !== publication.saleTermsVersion) {
    throw new StoreConflictError("Product changed while preparing the Admin publication workspace.");
  }
  return {
    id: product.id,
    version: encodeRevision({ draft: publication.draftVersion, state: publication.stateVersion, saleTerms: publication.saleTermsVersion }),
    status: "DRAFT" as const,
    publicationNeedsUpdate: false,
    publicationBlockers: publication.blockers,
    acceptanceMode: salesPlan?.current.acceptanceMode ?? "INSTANT" as const,
    adminEnglishReview: publication.englishReview,
    draft: { slug: product.slug, publicTitle: product.publicTitle, content: product.content, currency: product.currency, unitAmount: product.unitAmount },
    sellerDisplayName: product.seller?.sellerDisplayName ?? null,
    saleTerms: terms.saleTerms,
    offers,
    media: media.map((asset) => ({ ...asset, previewUrl: `/admin/api/product-workspaces/${encodeURIComponent(providerId)}/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(asset.id)}` })),
  };
}

async function providerProfileDto(actor: PublicationAdminDraftActor, providerId: string) {
  const repository = experiencePublicationRepository();
  if (!repository) throw new Error("store unavailable");
  const [{ provider, profile }, media] = await Promise.all([
    repository.getAdminProvider(actor, providerId),
    repository.getAdminProviderMedia(actor, providerId),
  ]);
  return {
    provider,
    profile,
    providerMedia: {
      ...media,
      assets: media.assets.map((asset) => ({
        ...asset,
        previewUrl: `/admin/api/product-workspaces/${encodeURIComponent(providerId)}/provider-media/${encodeURIComponent(asset.id)}`,
      })),
    },
    consentVersion: PROVIDER_PUBLIC_PROFILE_CONSENT_VERSION,
    managedSalesAvailable: managedServerSettings() !== null,
  };
}

export async function adminDraftSellerCollection(request: Request): Promise<Response> {
  const auth = await authorize(request, request.method !== "GET");
  if (!auth.ok) return auth.response;
  if ((request.method !== "GET" && request.method !== "POST") || new URL(request.url).search) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const repository = experiencePublicationRepository();
  if (!repository) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    if (request.method === "GET") {
      const [sellers, providers] = await Promise.all([
        repository.listAdminDraftSellers(auth.actor),
        repository.listAdminProviders(auth.actor),
      ]);
      return adminJson({ sellers, providers, consentVersion: PROVIDER_PUBLIC_PROFILE_CONSENT_VERSION });
    }
    const body = await parseJson(request);
    if (body instanceof Response || !validProviderProfile(body)) return body instanceof Response ? body : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
    const profile = await repository.createAdminProvider(auth.actor, {
      publicDisplayName: body.publicDisplayName,
      ...(body.publicDisplayNameEn === undefined ? {} : { publicDisplayNameEn: body.publicDisplayNameEn }),
      providerKind: body.providerKind,
      consentVersion: body.consentVersion,
    });
    return adminJson({ profile, consentVersion: PROVIDER_PUBLIC_PROFILE_CONSENT_VERSION }, 201);
  }
  catch (error) { return mapStoreError(error); }
}

export async function adminProviderProfileRequest(request: Request, context: ProviderContext): Promise<Response> {
  const auth = await authorize(request, request.method !== "GET");
  if (!auth.ok) return auth.response;
  const { providerId } = await context.params;
  if (!ID.test(providerId) || new URL(request.url).search || (request.method !== "GET" && request.method !== "PUT")) {
    return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  }
  const repository = experiencePublicationRepository();
  if (!repository) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    if (request.method === "GET") return adminJson(await providerProfileDto(auth.actor, providerId));
    const body = await parseJson(request);
    if (body instanceof Response || !exactKeys(body, ["expectedVersion", "profile"]) || !validProviderProfile(body.profile)
      || (body.expectedVersion !== null && (!Number.isSafeInteger(body.expectedVersion) || (body.expectedVersion as number) < 1))) {
      return body instanceof Response ? body : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
    }
    const validated = body.profile as ExperienceAdminProviderPublicProfileInput & { readonly consentConfirmed: true };
    await repository.saveAdminProviderPublicProfile(auth.actor, providerId, body.expectedVersion as number | null, {
      publicDisplayName: validated.publicDisplayName,
      ...(validated.publicDisplayNameEn === undefined ? {} : { publicDisplayNameEn: validated.publicDisplayNameEn }),
      providerKind: validated.providerKind,
      consentVersion: validated.consentVersion,
    });
    return adminJson(await providerProfileDto(auth.actor, providerId));
  } catch (error) { return mapStoreError(error); }
}

export async function adminDraftProductCollection(request: Request, context: ProviderContext): Promise<Response> {
  const auth = await authorize(request, request.method !== "GET");
  if (!auth.ok) return auth.response;
  const { providerId } = await context.params;
  if (!ID.test(providerId) || new URL(request.url).search || (request.method !== "GET" && request.method !== "POST")) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const repository = experiencePublicationRepository();
  if (!repository) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    if (request.method === "GET") {
      const products = await repository.listAdminDraftProducts(auth.actor, providerId);
      return adminJson({
        products: await Promise.all(products.map((product) => productDto(auth.actor, providerId, product.id))),
        publicationConsentVersion: config.experiencePublicationConsentVersion,
        managedSalesAvailable: managedServerSettings() !== null,
      });
    }
    const body = await parseJson(request);
    if (body instanceof Response || !validDraft(body)) return body instanceof Response ? body : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
    const managed = managedDraftSettings((body as ProductDraftBody).managedSales);
    if ((body as ProductDraftBody).managedSales && !managed) return adminJson({ error: { code: "MANAGED_SALES_UNAVAILABLE" } }, 503);
    const draft = { slug: body.slug, publicTitle: body.publicTitle, content: body.content, currency: body.currency, unitAmount: body.unitAmount };
    const created = await repository.createDraftAsAdmin(auth.actor, providerId, draft as ExperiencePublicationDraftCreateInput, managed ?? undefined);
    return adminJson({ product: await productDto(auth.actor, providerId, created.id), publicationConsentVersion: config.experiencePublicationConsentVersion }, 201);
  } catch (error) { return mapStoreError(error); }
}

export async function adminDraftProductRequest(request: Request, context: ProductContext): Promise<Response> {
  const auth = await authorize(request, request.method !== "GET");
  if (!auth.ok) return auth.response;
  const { providerId, productId } = await context.params;
  if (!ID.test(providerId) || !ID.test(productId) || new URL(request.url).search || (request.method !== "GET" && request.method !== "PATCH")) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const repository = experiencePublicationRepository();
  if (!repository) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    if (request.method === "GET") return adminJson({ product: await productDto(auth.actor, providerId, productId), publicationConsentVersion: config.experiencePublicationConsentVersion });
    const body = await parseJson(request);
    if (body instanceof Response || !exactKeys(body, ["version", "draft"]) || !validDraft(body.draft)) return body instanceof Response ? body : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
    const revision = decodeRevision(body.version);
    if (!revision) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
    const current = await repository.getAdminDraftProduct(auth.actor, providerId, productId);
    const draft = body.draft as ProductDraftBody;
    await repository.saveDraftAsAdmin(auth.actor, providerId, {
      id: productId, ...draft, content: draft.content, cancellationTermsRef: current.cancellationTermsRef,
    } as ExperiencePublicationDraftInput, revision.draft);
    return adminJson({ product: await productDto(auth.actor, providerId, productId), publicationUpdated: false, publicationConsentVersion: config.experiencePublicationConsentVersion });
  } catch (error) { return mapStoreError(error); }
}

export async function adminDraftEnglishReviewRequest(request: Request, context: ProductContext): Promise<Response> {
  const auth = await authorize(request, true);
  if (!auth.ok) return auth.response;
  const { providerId, productId } = await context.params;
  if (!ID.test(providerId) || !ID.test(productId) || new URL(request.url).search || request.method !== "POST") return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const body = await parseJson(request);
  if (body instanceof Response || !exactKeys(body, ["version", "reviewed"]) || body.reviewed !== true) {
    return body instanceof Response ? body : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  }
  const revision = decodeRevision(body.version);
  if (!revision) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  const repository = experiencePublicationRepository();
  if (!repository) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    await repository.reviewAdminDraftEnglish(auth.actor, providerId, productId, revision.draft);
    return adminJson({
      product: await productDto(auth.actor, providerId, productId),
      publicationConsentVersion: config.experiencePublicationConsentVersion,
    });
  } catch (error) { return mapStoreError(error); }
}

export async function adminDraftPublishRequest(request: Request, context: ProductContext): Promise<Response> {
  const auth = await authorize(request, true);
  if (!auth.ok) return auth.response;
  const { providerId, productId } = await context.params;
  if (!ID.test(providerId) || !ID.test(productId) || new URL(request.url).search || request.method !== "POST") return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const body = await parseJson(request);
  if (body instanceof Response || !exactKeys(body, ["version", "accepted", "sellerConfirmationMethod", "photoRightsConfirmed", "consentVersion"])
    || body.accepted !== true || body.photoRightsConfirmed !== true
    || (body.sellerConfirmationMethod !== "VERBAL" && body.sellerConfirmationMethod !== "WRITTEN")
    || typeof body.consentVersion !== "string" || body.consentVersion.length < 1 || body.consentVersion.length > 160) {
    return body instanceof Response ? body : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  }
  if (body.consentVersion !== config.experiencePublicationConsentVersion) {
    return adminJson({ error: { code: "PUBLICATION_BLOCKED", blockers: ["CONSENT_OUTDATED"] } }, 422);
  }
  const revision = decodeRevision(body.version);
  if (!revision) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  const repository = experiencePublicationRepository();
  if (!repository) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    const payoutConsentVersion = config.experiencePayoutAccountConsentVersion;
    const current = await repository.getAdminDraftPublicationStatus(auth.actor, providerId, productId, body.consentVersion, payoutConsentVersion);
    if (current.draftVersion !== revision.draft || current.stateVersion !== revision.state || current.saleTermsVersion !== revision.saleTerms) {
      throw new StoreConflictError("Publication changed before the payout account check.");
    }
    if (current.blockers.length) throw new ExperiencePublicationBlockedError(current.blockers);

    let accountCheck = null;
    if (current.payoutAccountRef !== null) {
      const platformStripeKey = process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY?.trim();
      const unavailable = () => adminJson({ error: { code: "PAYOUT_CHECK_UNAVAILABLE" } }, 503);
      if (!platformStripeKey) return unavailable();
      const stripe = await retrieveConnectedAccount({ accountId: current.payoutAccountRef, platformStripeKey }).catch(() => null);
      if (stripe === null || stripe.kind === "unreachable") return unavailable();
      if (stripe.kind !== "ready") throw new ExperiencePublicationBlockedError(["CONNECT_NOT_READY"]);
      accountCheck = { stripeConnectAccountRef: current.payoutAccountRef, checkedAtUtc: new Date().toISOString() };
    }
    const managed = await managedExperienceSalesRepository()?.get(providerId, productId);
    if (managed?.current.chargeMode === "PLATFORM") {
      const settings = managedServerSettings();
      const platformStripeKey = process.env.EXPERIENCE_STRIPE_PLATFORM_SECRET_KEY?.trim();
      if (!settings || !platformStripeKey || settings.seller.platformAccountId !== managed.current.stripeAccountRef) {
        return adminJson({ error: { code: "PAYOUT_CHECK_UNAVAILABLE" } }, 503);
      }
      const platform = await retrievePlatformAccount({ expectedAccountId: settings.seller.platformAccountId, platformStripeKey }).catch(() => null);
      if (!platform || !platform.chargesEnabled || !platform.detailsSubmitted || platform.country !== "JP" || platform.defaultCurrency !== "JPY") {
        throw new ExperiencePublicationBlockedError(["CONNECT_NOT_READY"]);
      }
      accountCheck = { stripeConnectAccountRef: settings.seller.platformAccountId, checkedAtUtc: new Date().toISOString() };
    }

    const state = await repository.publishAdminDraft(auth.actor, providerId, productId, {
      expectedDraftVersion: revision.draft,
      expectedStateVersion: revision.state,
      expectedSaleTermsVersion: revision.saleTerms,
      consentVersion: body.consentVersion,
      accepted: true,
      sellerConfirmationMethod: body.sellerConfirmationMethod,
      photoRightsConfirmed: true,
      payoutConsentVersion,
      accountCheck,
    });
    return adminJson({ publication: { status: "PUBLISHED", version: state.version } });
  } catch (error) { return mapStoreError(error); }
}

export async function adminDraftSaleTermsRequest(request: Request, context: ProductContext): Promise<Response> {
  const auth = await authorize(request, true);
  if (!auth.ok) return auth.response;
  const { providerId, productId } = await context.params;
  if (!ID.test(providerId) || !ID.test(productId) || new URL(request.url).search || request.method !== "PUT") return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const body = await parseJson(request);
  if (body instanceof Response || !exactKeys(body, ["version", "saleTerms"]) || !validSaleTermsShape(body.saleTerms)) return body instanceof Response ? body : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  const revision = decodeRevision(body.version);
  if (!revision) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  try { validSaleTerms(body.saleTerms); } catch { return adminJson({ error: { code: "INVALID_INPUT" } }, 400); }
  const repository = experiencePublicationRepository();
  if (!repository) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    await repository.saveSaleTermsAsAdmin(auth.actor, providerId, productId, {
      expectedDraftVersion: revision.draft, expectedSaleTermsVersion: revision.saleTerms,
      saleTerms: body.saleTerms as ProductSaleTermsInput,
    });
    return adminJson({ product: await productDto(auth.actor, providerId, productId), publicationUpdated: false, publicationConsentVersion: config.experiencePublicationConsentVersion });
  } catch (error) { return mapStoreError(error); }
}

export async function adminDraftMediaRequest(request: Request, context: ProductContext): Promise<Response> {
  const auth = await authorize(request, true);
  if (!auth.ok) return auth.response;
  const { providerId, productId } = await context.params;
  if (!ID.test(providerId) || !ID.test(productId) || new URL(request.url).search || (request.method !== "POST" && request.method !== "PUT")) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const repository = experiencePublicationRepository();
  if (!repository) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  if (request.method === "PUT") {
    const body = await parseJson(request);
    if (body instanceof Response || !exactKeys(body, ["version", "media"]) || !Array.isArray(body.media) || body.media.length > 20) return body instanceof Response ? body : adminJson({ error: { code: "INVALID_INPUT" } }, 400);
    const revision = decodeRevision(body.version);
    if (!revision) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
    const media: ExperienceHostMediaSelectionInput[] = [];
    for (const item of body.media) {
      if (!isRecord(item) || !exactKeys(item, ["id", "altText", "altTextJa", "publicCredit"])
        || typeof item.id !== "string" || typeof item.altText !== "string" || typeof item.altTextJa !== "string"
        || (item.publicCredit !== null && typeof item.publicCredit !== "string")) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
      media.push({ id: item.id, altText: item.altText, altTextJa: item.altTextJa, publicCredit: item.publicCredit as string | null });
    }
    try {
      await repository.saveMediaSelectionAsAdmin(auth.actor, providerId, productId, revision.draft, media);
      return adminJson({ product: await productDto(auth.actor, providerId, productId), publicationConsentVersion: config.experiencePublicationConsentVersion });
    } catch (error) { return mapStoreError(error); }
  }
  if (request.headers.get("x-experience-photo-rights-confirmed") !== "true") return adminJson({ error: { code: "PHOTO_RIGHTS_CONFIRMATION_REQUIRED" } }, 422);
  const altText = decodeBase64UrlHeader(request.headers.get("x-experience-photo-alt-text-utf8-base64url")) ?? "";
  const altTextJa = decodeBase64UrlHeader(request.headers.get("x-experience-photo-alt-text-ja-utf8-base64url")) ?? "";
  const creditHeader = request.headers.get("x-experience-photo-credit-utf8-base64url");
  const publicCredit = creditHeader === null ? null : decodeBase64UrlHeader(creditHeader);
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (altText.trim() === "" || altText.length > 500 || altTextJa.trim() === "" || altTextJa.length > 500
    || request.headers.get("x-experience-media-placement") !== "GALLERY"
    || (creditHeader !== null && publicCredit === null) || (publicCredit !== null && (publicCredit.trim() === "" || publicCredit.length > 300))) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  if (mediaType !== "image/jpeg" && mediaType !== "image/png") return adminJson({ error: { code: "UNSUPPORTED_FORMAT" } }, 415);
  const storage = experiencePublicMediaStorage();
  if (!storage) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  let original: Buffer;
  let processed: Awaited<ReturnType<typeof processGuideCoverImage>>;
  try { original = await readGuideCoverInput(request); processed = await processGuideCoverImage(original); }
  catch (error) {
    if (error instanceof GuideCoverImageError) return adminJson({ error: { code: error.code.toUpperCase() } }, error.code === "payload_too_large" ? 413 : error.code === "unsupported_format" ? 415 : 400);
    return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  }
  const id = randomUUID();
  const objectKey = `experience-products/${id}.jpg`;
  let stored = false;
  let registered = false;
  try {
    await storage.write(objectKey, processed.bytes); stored = true;
    const asset: ExperienceHostMediaAssetInput = {
      id, objectKey, sourceRefHash: createHash("sha256").update(original).digest("hex"),
      width: processed.width, height: processed.height, byteSize: processed.bytes.byteLength,
      altText, altTextJa, publicCredit,
    };
    const registeredAsset = await repository.addMediaAsAdmin(auth.actor, providerId, productId, asset); registered = true;
    if (registeredAsset.id !== id) await storage.remove(objectKey).catch(() => undefined);
    return adminJson({ product: await productDto(auth.actor, providerId, productId), publicationConsentVersion: config.experiencePublicationConsentVersion }, 201);
  } catch (error) {
    if (stored && !registered) await storage.remove(objectKey).catch(() => undefined);
    return mapStoreError(error);
  }
}

export async function adminDraftMediaAssetRequest(request: Request, context: AssetContext): Promise<Response> {
  const auth = await authorize(request, request.method !== "GET");
  if (!auth.ok) return auth.response;
  const { providerId, productId, assetId } = await context.params;
  if (request.method !== "GET" || !ID.test(providerId) || !ID.test(productId) || !UUID_V4.test(assetId) || new URL(request.url).search) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const repository = experiencePublicationRepository();
  const storage = experiencePublicMediaStorage();
  if (!repository || !storage) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    const asset = (await repository.listAdminDraftMedia(auth.actor, providerId, productId)).find((item) => item.id === assetId);
    if (!asset) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
    const bytes = await storage.read(`experience-products/${asset.id}.jpg`);
    if (bytes.byteLength !== asset.byteSize) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
    return new Response(Uint8Array.from(bytes).buffer, { headers: {
      "cache-control": "private, no-store", "content-type": "image/jpeg", "content-length": String(bytes.byteLength),
      "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow",
    } });
  } catch (error) { return mapStoreError(error); }
}

export async function adminProviderMediaRequest(request: Request, context: ProviderContext): Promise<Response> {
  const auth = await authorize(request, true);
  if (!auth.ok) return auth.response;
  const { providerId } = await context.params;
  if (request.method !== "POST" || !ID.test(providerId) || new URL(request.url).search) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  if (request.headers.get("x-experience-photo-rights-confirmed") !== "true"
    || request.headers.get("x-experience-provider-profile-consent-version") !== PROVIDER_PUBLIC_PROFILE_CONSENT_VERSION) {
    return adminJson({ error: { code: "PHOTO_RIGHTS_CONFIRMATION_REQUIRED" } }, 422);
  }
  const placement = request.headers.get("x-experience-media-placement");
  const versionHeader = request.headers.get("x-experience-provider-media-version");
  const mediaVersion = versionHeader && /^\d+$/.test(versionHeader) ? Number(versionHeader) : Number.NaN;
  const altText = decodeBase64UrlHeader(request.headers.get("x-experience-photo-alt-text-utf8-base64url")) ?? "";
  const altTextJa = decodeBase64UrlHeader(request.headers.get("x-experience-photo-alt-text-ja-utf8-base64url")) ?? "";
  const creditHeader = request.headers.get("x-experience-photo-credit-utf8-base64url");
  const publicCredit = creditHeader === null ? null : decodeBase64UrlHeader(creditHeader);
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if ((placement !== "PROVIDER_PHOTO" && placement !== "BUSINESS_LOGO")
    || !Number.isSafeInteger(mediaVersion) || mediaVersion < 1
    || altText.trim() === "" || altText.length > 500 || altTextJa.trim() === "" || altTextJa.length > 500
    || (creditHeader !== null && publicCredit === null)
    || (publicCredit !== null && (publicCredit.trim() === "" || publicCredit.length > 300))) {
    return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  }
  if (mediaType !== "image/jpeg" && mediaType !== "image/png") return adminJson({ error: { code: "UNSUPPORTED_FORMAT" } }, 415);
  const repository = experiencePublicationRepository();
  const storage = experiencePublicMediaStorage();
  if (!repository || !storage) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    const current = await repository.getAdminProvider(auth.actor, providerId);
    if (!current.profile) return adminJson({ error: { code: "PROFILE_REQUIRED" } }, 422);
  } catch (error) { return mapStoreError(error); }
  let original: Buffer;
  let processed: Awaited<ReturnType<typeof processGuideCoverImage>>;
  try { original = await readGuideCoverInput(request); processed = await processGuideCoverImage(original); }
  catch (error) {
    if (error instanceof GuideCoverImageError) return adminJson({ error: { code: error.code.toUpperCase() } }, error.code === "payload_too_large" ? 413 : error.code === "unsupported_format" ? 415 : 400);
    return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
  }
  const id = randomUUID();
  const objectKey = `experience-provider-media/${id}.jpg`;
  let stored = false;
  let registered = false;
  try {
    const before = await repository.getAdminProviderMedia(auth.actor, providerId);
    const old = before.assets.find((asset) => asset.placement === placement);
    await storage.write(objectKey, processed.bytes); stored = true;
    const asset: ExperienceHostProviderMediaAssetInput = {
      id, objectKey, sourceRefHash: createHash("sha256").update(original).digest("hex"),
      width: processed.width, height: processed.height, byteSize: processed.bytes.byteLength,
      placement, altText, altTextJa, publicCredit,
    };
    await repository.addProviderMediaAsAdmin(
      auth.actor, providerId, mediaVersion, PROVIDER_PUBLIC_PROFILE_CONSENT_VERSION, asset,
    );
    registered = true;
    if (old) await storage.remove(`experience-provider-media/${old.id}.jpg`).catch(() => undefined);
    return adminJson(await providerProfileDto(auth.actor, providerId), 201);
  } catch (error) {
    if (stored && !registered) await storage.remove(objectKey).catch(() => undefined);
    return mapStoreError(error);
  }
}

export async function adminProviderMediaAssetRequest(request: Request, context: ProviderAssetContext): Promise<Response> {
  const auth = await authorize(request, request.method !== "GET");
  if (!auth.ok) return auth.response;
  const { providerId, assetId } = await context.params;
  if (!ID.test(providerId) || !UUID_V4.test(assetId) || new URL(request.url).search
    || (request.method !== "GET" && request.method !== "DELETE")) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
  const repository = experiencePublicationRepository();
  const storage = experiencePublicMediaStorage();
  if (!repository || !storage) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
  try {
    const media = await repository.getAdminProviderMedia(auth.actor, providerId);
    const asset = media.assets.find((item) => item.id === assetId);
    if (!asset) return adminJson({ error: { code: "NOT_FOUND" } }, 404);
    if (request.method === "GET") {
      const bytes = await storage.read(`experience-provider-media/${asset.id}.jpg`);
      if (bytes.byteLength !== asset.byteSize) return adminJson({ error: { code: "UNAVAILABLE" } }, 503);
      return new Response(Uint8Array.from(bytes).buffer, { headers: {
        "cache-control": "private, no-store", "content-type": "image/jpeg", "content-length": String(bytes.byteLength),
        "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow",
      } });
    }
    const versionHeader = request.headers.get("x-experience-provider-media-version");
    const expectedVersion = versionHeader && /^\d+$/.test(versionHeader) ? Number(versionHeader) : Number.NaN;
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) return adminJson({ error: { code: "INVALID_INPUT" } }, 400);
    await repository.revokeProviderMediaAsAdmin(auth.actor, providerId, assetId, expectedVersion);
    await storage.remove(`experience-provider-media/${assetId}.jpg`).catch(() => undefined);
    return adminJson(await providerProfileDto(auth.actor, providerId));
  } catch (error) { return mapStoreError(error); }
}

export async function adminDraftCalendarRequest(request: Request, context: ProductContext): Promise<Response> {
  const auth = await authorize(request, request.method !== "GET");
  if (!auth.ok) return auth.response;
  const { providerId, productId } = await context.params;
  const url = new URL(request.url);
  if (!ID.test(providerId) || !ID.test(productId) || (request.method !== "GET" && request.method !== "POST")
    || (request.method === "POST" && url.search)) return adminJson({ error: "not_found" }, 404);
  const store = experienceStore();
  const repository = experiencePublicationRepository();
  if (!store || !repository) return adminJson({ error: "calendar_not_configured" }, 503);
  try {
    const product = await repository.getAdminDraftProduct(auth.actor, providerId, productId);
    if (request.method === "GET") {
      const fromDate = url.searchParams.get("fromDate");
      const toDate = url.searchParams.get("toDate");
      const queryKeys = [...url.searchParams.keys()].sort();
      if (queryKeys.length !== 3 || queryKeys.join(",") !== "fromDate,providerId,toDate"
        || url.searchParams.get("providerId") !== providerId || !fromDate || !toDate) {
        return adminJson({ error: "invalid_range" }, 400);
      }
      try {
        assertLocalDate(fromDate, "fromDate");
        assertLocalDate(toDate, "toDate");
        const distance = localDateDistance(fromDate, toDate);
        if (distance < 0 || distance > 89) return adminJson({ error: "invalid_range" }, 400);
      } catch {
        return adminJson({ error: "invalid_range" }, 400);
      }
      const views = await store.listDraftScheduleAsAdmin(auth.actor, providerId, productId);
      const rules = views.map((view) => ({ ...view.rule.rule, experienceId: productId }));
      const occurrences = views.flatMap((view) => expandOccurrences({
        rule: view.rule.rule, overrides: view.overrides.map((item) => item.override),
        salesStates: view.salesStates.map((item) => item.state), fromDate, toDate,
      }).map((item) => ({ ...item, experienceId: productId, experienceTitle: product.publicTitle,
        availableSeats: item.capacity, confirmedSeats: 0, heldSeats: 0, availabilityReason: "AVAILABLE" as const, canReschedule: false })));
      return adminJson({ scope: "MEMBER", preview: false, canEdit: true, experiences: [{ id: productId, title: product.publicTitle }],
        rules, occurrences, busyIntervals: [], google: { connected: false, canManage: false, blockingEnabled: false, syncStatus: "STALE" } });
    }
    const body = await parseJson(request);
    if (body instanceof Response || !exactKeys(body, ["providerId", "action", "experienceId", "rule", "commandId"])
      || body.providerId !== providerId || body.experienceId !== productId || body.action !== "createRule"
      || typeof body.commandId !== "string" || !UUID_V4.test(body.commandId) || !isRecord(body.rule)) return body instanceof Response ? body : adminJson({ error: "invalid_body" }, 400);
    const rule: ScheduleRule = parseScheduleRule({ ...body.rule, id: body.commandId });
    const saved = await store.saveDraftScheduleRuleAsAdmin(auth.actor, providerId, productId, rule, null, body.commandId);
    return adminJson({ id: saved.aggregateId, version: saved.version }, saved.repeated ? 200 : 201);
  } catch (error) { return mapStoreError(error); }
}
