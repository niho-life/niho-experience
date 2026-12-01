import { readBoundedJson, ResponseBodyTooLarge } from "@/lib/read-bounded-json";
import { type NextRequest } from "next/server";
import { StoreAccessDeniedError, StoreConflictError } from "@niho-experience/experience-store";
import { hostAccounts, productOperatorRepository } from "@/lib/experience/store-server";
import { clearOperatorInvitationCookie, clearOperatorInvitationIdentityCookie, decodeOperatorInvitationCookie, decodeOperatorInvitationIdentityCookie, OPERATOR_INVITATION_COOKIE, OPERATOR_INVITATION_IDENTITY_COOKIE } from "@/lib/host/operator-invitation-cookie";
import { mutationFromSameOrigin } from "@/lib/host/relay";
import { invitationIdOrNull, withProvider } from "@/lib/host/routes";
import { endPreviousSession, setSignedInCookies } from "@/lib/host/niho-login";
import { hostNotFound, loadHostProviders, noStoreJson, readHostSession, siteOrigin } from "@/lib/host/server";
import { accessTokenUsable } from "@/lib/host/session";
import { config } from "@/lib/config";

export const runtime = "nodejs";

export async function POST(request: NextRequest, { params }: { params: Promise<{ invitationId: string }> }) {
  if (!config.hostConsoleEnabled || config.apiMode !== "http") return hostNotFound();
  if (!mutationFromSameOrigin("POST", request.headers, siteOrigin())) return noStoreJson({ error: "cross_site_request" }, 403);
  if (request.headers.get("content-type")?.split(";", 1)[0] !== "application/json") return noStoreJson({ error: "invalid_content_type" }, 415);
  if (Number(request.headers.get("content-length") ?? 0) > 1024) return noStoreJson({ error: "payload_too_large" }, 413);
  try {
    const body = await readBoundedJson(request, 1024, { fatalUtf8: true });
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0) return noStoreJson({ error: "invalid_input" }, 400);
  } catch (error) { return noStoreJson({ error: error instanceof ResponseBodyTooLarge ? "payload_too_large" : "invalid_input" }, error instanceof ResponseBodyTooLarge ? 413 : 400); }
  const invitationId = invitationIdOrNull((await params).invitationId);
  if (!invitationId) return noStoreJson({ error: "not_found" }, 404);
  const prepared = decodeOperatorInvitationCookie(request.cookies.get(OPERATOR_INVITATION_COOKIE)?.value);
  if (!prepared || prepared.invitationId !== invitationId) return noStoreJson({ error: "invalid_invitation_session" }, 403);
  const repository = productOperatorRepository();
  if (!repository) return noStoreJson({ error: "unavailable" }, 503);

  // A just-verified identity for this invitation wins over an older host session left in the browser after account switch.
  const pending = decodeOperatorInvitationIdentityCookie(request.cookies.get(OPERATOR_INVITATION_IDENTITY_COOKIE)?.value);
  if (pending?.invitationId === invitationId && config.hostAccountsEnabled && config.hostNihoLoginEnabled) {
    const accounts = hostAccounts();
    if (!accounts) return noStoreJson({ error: "unavailable" }, 503);
    try {
      const accepted = await repository.acceptForNihoIdentity(invitationId, prepared.token, {
        nihoUserId: pending.nihoUserId,
        authenticatedAtUtc: pending.authenticatedAtUtc,
        nowUtc: new Date().toISOString(),
        profile: { displayName: pending.displayName, iconUrl: pending.iconUrl },
      });
      const now = Date.now();
      await endPreviousSession(request, accounts, accepted.session, now);
      const response = noStoreJson({ href: withProvider("/host/calendar", accepted.grant.providerId) });
      setSignedInCookies(response, accepted.session, now);
      clearOperatorInvitationCookie(response);
      clearOperatorInvitationIdentityCookie(response);
      return response;
    } catch (error) {
      if (error instanceof StoreConflictError) return noStoreJson({ error: "already_accepted" }, 409);
      if (error instanceof StoreAccessDeniedError) return noStoreJson({ error: "invalid_invitation" }, 403);
      return noStoreJson({ error: "unavailable" }, 503);
    }
  }

  const session = await readHostSession();
  if (!session || !accessTokenUsable(session, Date.now())) return noStoreJson({ error: "unauthenticated" }, 401);
  const identity = await loadHostProviders();
  if (identity.status !== "ok") return noStoreJson({ error: identity.status === "error" ? "identity_unavailable" : "unauthenticated" }, identity.status === "error" ? 503 : 401);
  const actorId = identity.actorId;
  if (!actorId) return noStoreJson({ error: "identity_unavailable" }, 503);
  try {
    const grant = await repository.accept(invitationId, prepared.token, actorId);
    const response = noStoreJson({ href: withProvider("/host/calendar", grant.providerId) });
    clearOperatorInvitationCookie(response);
    clearOperatorInvitationIdentityCookie(response);
    return response;
  } catch (error) {
    if (error instanceof StoreConflictError) return noStoreJson({ error: "already_accepted" }, 409);
    if (error instanceof StoreAccessDeniedError) return noStoreJson({ error: "invalid_invitation" }, 403);
    return noStoreJson({ error: "unavailable" }, 503);
  }
}
