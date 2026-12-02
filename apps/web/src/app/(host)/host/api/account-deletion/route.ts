import { NextResponse } from "next/server";
import { HOST_ACCOUNT_LIMITS, StoreAccessDeniedError, StoreValidationError } from "@niho-experience/experience-store";
import { DELETE_TEXT, sameHostName } from "@/host/closure";
import { config } from "@/lib/config";
import { hostAccountDeletionRepository } from "@/lib/experience/store-server";
import { clearAccountSessionCookie, clearLinkBindingCookie } from "@/lib/host/accounts";
import { readBoundedJson } from "@/lib/host/bounded-json";
import { hostIntroPath } from "@/lib/host/intro-path";
import { reauthenticationHref } from "@/lib/host/niho-identity-server";
import { mutationFromSameOrigin } from "@/lib/host/relay";
import { clearChosenHostCookies } from "@/lib/host/chosen-provider-server";
import { clearReturningHostCookie } from "@/lib/host/returning-host";
import { HOST_ACCOUNT_PATH, HOST_EMAIL_SIGN_IN_PATH, withQuery } from "@/lib/host/routes";
import { clearLoginCookie, clearRegistrationCookie, clearSessionCookie, isHostMock, noStoreJson, readHostSession } from "@/lib/host/server";
import { recentlyAuthenticated } from "@/lib/host/session";

const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where a sign-in made again for deleting comes back to: やめたいとき on the account screen. */
const DELETE_RETURN = `${HOST_ACCOUNT_PATH}#account-leave`;

function deleteInput(value: unknown): { readonly commandId: string; readonly confirm: string } | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { commandId, confirm, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  if (typeof commandId !== "string" || !COMMAND_ID.test(commandId)) return null;
  if (typeof confirm !== "string" || confirm.length > 100) return null;
  return { commandId, confirm };
}

/** Deleted (now or before): this browser is signed out as by ログアウト, and the screen goes to the host introduction. */
function signedOut(outcome: "DELETED" | "ALREADY_DELETED"): NextResponse {
  const response = noStoreJson({ outcome, next: hostIntroPath() });
  clearAccountSessionCookie(response);
  clearReturningHostCookie(response);
  clearLinkBindingCookie(response);
  clearLoginCookie(response);
  clearRegistrationCookie(response);
  clearSessionCookie(response);
  // The host chosen in the console (#964) goes with the account.
  clearChosenHostCookies(response);
  return response;
}

/**
 * The signed-in person deletes their own host account (#942, ADR 0004 §12). The body names the command (one per opening of the dialog)
 * and the confirming words as typed (400 `confirm` unless they read 「アカウントを消す」); who is deleted is the session. As closing a
 * host: same-origin only, a sign-in within 30 minutes (else 401 `reauth` with where to sign in again, back to やめたいとき), and a second
 * press answers ALREADY_DELETED. While the person is the OWNER of an open host: 409 `owner` (close it first). In the mock preview
 * nothing changes.
 */
export async function POST(request: Request) {
  if (!mutationFromSameOrigin(request.method, request.headers, new URL(config.siteUrl).origin)) return noStoreJson({ error: "forbidden" }, 403);
  if (new URL(request.url).search) return noStoreJson({ error: "invalid_request" }, 400);
  const body = await readBoundedJson(request, 1_024);
  if (!body.ok) return noStoreJson({ error: body.reason === "too_large" ? "too_large" : "invalid_request" }, body.reason === "too_large" ? 413 : 400);
  const input = deleteInput(body.value);
  if (!input) return noStoreJson({ error: "invalid_request" }, 400);
  if (!sameHostName(input.confirm, DELETE_TEXT.phrase)) return noStoreJson({ error: "confirm" }, 400);
  if (isHostMock()) return noStoreJson({ outcome: "DELETED", next: hostIntroPath() });

  const repository = hostAccountDeletionRepository();
  if (!repository) return noStoreJson({ error: "not_found" }, 404);
  let session: Awaited<ReturnType<typeof readHostSession>>;
  try { session = await readHostSession(); }
  catch { return noStoreJson({ error: "deletion_unavailable" }, 503); }
  // Signed out (or deleted by a press whose answer never arrived): the screen goes to the host introduction rather than saying it failed.
  if (!session || session.kind !== "experience") return noStoreJson({ error: "unauthenticated", next: hostIntroPath() }, 401);
  if (!recentlyAuthenticated(session, Date.now(), HOST_ACCOUNT_LIMITS.recentAuthenticationMinutes)) {
    const emailed = withQuery(HOST_EMAIL_SIGN_IN_PATH, { reauth: "1", next: DELETE_RETURN });
    return noStoreJson({ error: "reauth", href: await reauthenticationHref(session.hostAccountId, DELETE_RETURN).catch(() => emailed) }, 401);
  }

  try {
    const result = await repository.delete({ hostAccountId: session.hostAccountId, commandId: input.commandId });
    if (result.outcome === "BLOCKED") return noStoreJson({ error: "owner", owners: result.ownerOf.length }, 409);
    return signedOut(result.outcome);
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return noStoreJson({ error: "forbidden" }, 403);
    if (error instanceof StoreValidationError) return noStoreJson({ error: "invalid_request" }, 400);
    const record = error && typeof error === "object" ? error as { code?: unknown } : {};
    console.error(JSON.stringify({ event: "host_account_deletion_failed", ...(typeof record.code === "string" && /^[0-9A-Z]{5}$/.test(record.code) ? { code: record.code } : {}) }));
    return noStoreJson({ error: "deletion_unavailable" }, 503);
  }
}
