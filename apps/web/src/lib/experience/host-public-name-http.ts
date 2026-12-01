import "server-only";
import { PROVIDER_PUBLIC_NAME_CONSENT_VERSION, ProviderPublicNameError, StoreAccessDeniedError, StoreConflictError, StoreValidationError } from "@niho-experience/experience-store";
import { noStoreJson, readHostSession } from "@/lib/host/server";
import { accessTokenUsable } from "@/lib/host/session";
import { ResponseBodyTooLarge, readBoundedJson } from "@/lib/read-bounded-json";
import { publicationHostBoundary, publicationHostMutationAllowed } from "./publication-host-boundary";
import { requestedProviderId } from "./provider-context";
import { providerPublicNameRepository } from "./store-server";

const BODY_LIMIT = 8 * 1024;
type JsonObject = Record<string, unknown>;
const error = (code: string, status: number) => noStoreJson({ error: { code } }, status);
const isObject = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: JsonObject, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const version = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

async function bodyOf(request: Request): Promise<JsonObject | Response> {
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return error("INVALID_INPUT", 400);
  try {
    const value: unknown = await readBoundedJson(request, BODY_LIMIT, { fatalUtf8: true });
    return isObject(value) ? value : error("INVALID_INPUT", 400);
  } catch (caught) {
    return error("INVALID_INPUT", caught instanceof ResponseBodyTooLarge ? 413 : 400);
  }
}

function storeError(caught: unknown): Response {
  if (caught instanceof StoreAccessDeniedError) return error("FORBIDDEN", 403);
  if (caught instanceof StoreConflictError) return error("VERSION_CONFLICT", 409);
  // The reason a name was refused (#911): `error.code` stays INVALID_INPUT for every screen that reads only that; `reason` and `field` say which rule
  // and which of the two names (a PublicNameError carries the rule's code, never the name itself).
  if (caught instanceof ProviderPublicNameError) return noStoreJson({ error: { code: "INVALID_INPUT", reason: caught.code, field: caught.field } }, 422);
  if (caught instanceof StoreValidationError) return error("INVALID_INPUT", 422);
  return error("UNAVAILABLE", 503);
}

async function prepared(request: Request) {
  const session = await readHostSession().catch(() => null);
  // A public-name change is consented to by the Experience OWNER. The old NIHO provider profile is not a write path.
  if (!session || session.kind !== "experience" || !accessTokenUsable(session, Date.now())) return { ok: false as const, response: error("FORBIDDEN", 403) };
  const requested = requestedProviderId(request, { code: "INVALID_INPUT", status: 400 });
  if (!requested.ok) return requested;
  const boundary = await publicationHostBoundary("OWNER", { providerId: requested.providerId, sales: "none" });
  if (!boundary.ok) return boundary;
  if (boundary.value.actor.actorId !== session.hostAccountId) return { ok: false as const, response: error("FORBIDDEN", 403) };
  const repository = providerPublicNameRepository();
  if (!repository) return { ok: false as const, response: error("UNAVAILABLE", 503) };
  return { ok: true as const, actor: { providerId: boundary.value.actor.providerId, hostAccountId: session.hostAccountId }, repository };
}

export async function getHostPublicName(request: Request): Promise<Response> {
  const context = await prepared(request);
  if (!context.ok) return context.response;
  try {
    return noStoreJson({ publicName: await context.repository.get(context.actor), consentVersion: PROVIDER_PUBLIC_NAME_CONSENT_VERSION });
  } catch (caught) { return storeError(caught); }
}

export async function putHostPublicName(request: Request): Promise<Response> {
  if (!publicationHostMutationAllowed(request)) return error("FORBIDDEN", 403);
  const body = await bodyOf(request);
  if (body instanceof Response) return body;
  const keys = ["publicDisplayName", "publicDisplayNameEn", "expectedVersion", "consentVersion", "consentConfirmed"];
  if (Object.hasOwn(body, "providerKind")) keys.push("providerKind");
  if (!exactKeys(body, keys)) return error("INVALID_INPUT", 400);
  const { providerKind } = body;
  if (providerKind !== undefined && providerKind !== "PERSON" && providerKind !== "BUSINESS") return error("INVALID_INPUT", 400);
  if (typeof body.publicDisplayName !== "string" || (body.publicDisplayNameEn !== null && typeof body.publicDisplayNameEn !== "string")
    || !version(body.expectedVersion) || (body.expectedVersion === 0 && providerKind === undefined) || body.consentVersion !== PROVIDER_PUBLIC_NAME_CONSENT_VERSION || body.consentConfirmed !== true) return error("INVALID_INPUT", 400);
  const context = await prepared(request);
  if (!context.ok) return context.response;
  try {
    const publicName = await context.repository.save(context.actor, {
      publicDisplayName: body.publicDisplayName,
      publicDisplayNameEn: body.publicDisplayNameEn,
      ...(providerKind === undefined ? {} : { providerKind }),
      expectedVersion: body.expectedVersion,
      consentVersion: PROVIDER_PUBLIC_NAME_CONSENT_VERSION,
    });
    return noStoreJson({ publicName, consentVersion: PROVIDER_PUBLIC_NAME_CONSENT_VERSION });
  } catch (caught) { return storeError(caught); }
}
