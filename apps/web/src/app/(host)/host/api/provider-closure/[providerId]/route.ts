import { HOST_ACCOUNT_LIMITS, StoreAccessDeniedError, StoreValidationError } from "@niho-experience/experience-store";
import { revokeClosedHostGoogle } from "@/host/closure-server";
import { config } from "@/lib/config";
import { providerClosureRepository } from "@/lib/experience/store-server";
import { readBoundedJson } from "@/lib/host/bounded-json";
import { reauthenticationHref } from "@/lib/host/niho-identity-server";
import { nihoIdOrNull } from "@/lib/host/providers";
import { mutationFromSameOrigin } from "@/lib/host/relay";
import { HOST_ACCOUNT_PATH, HOST_EMAIL_SIGN_IN_PATH, withQuery } from "@/lib/host/routes";
import { isHostMock, noStoreJson, readHostSession } from "@/lib/host/server";
import { recentlyAuthenticated } from "@/lib/host/session";

type Context = { params: Promise<{ providerId: string }> };

const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where a sign-in made again for closing comes back to: やめたいとき on the account screen. */
const CLOSE_RETURN = `${HOST_ACCOUNT_PATH}#account-leave`;

function closeInput(value: unknown): { readonly commandId: string; readonly confirmName: string } | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { commandId, confirmName, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  if (typeof commandId !== "string" || !COMMAND_ID.test(commandId)) return null;
  if (typeof confirmName !== "string" || confirmName.length > 400) return null;
  return { commandId, confirmName };
}

/**
 * The OWNER closes the host (#942). The body names the command (one per opening of the dialog) and the host's name as typed; who closes is
 * the session. The store checks again, in the closing transaction, that nothing is left (409 `blocked` with what it found) and that the name
 * is the host's (400 `name`). After the commit, the Google grant is ended at Google (a failure there is logged and changes nothing).
 * A second press answers 200 ALREADY_CLOSED. In the mock preview nothing changes.
 *
 * It cannot be undone and the name to type is on the screen, so a session left open is not enough: as for withdrawing the payout
 * consent, the last sign-in must be within 30 minutes. Otherwise 401 `reauth` with where to sign in again (at NIHO for a bound NIHO
 * account, else by the emailed link), which comes back to やめたいとき; the screen goes there.
 */
export async function POST(request: Request, context: Context) {
  if (!mutationFromSameOrigin(request.method, request.headers, new URL(config.siteUrl).origin)) return noStoreJson({ error: "forbidden" }, 403);
  if (new URL(request.url).search) return noStoreJson({ error: "invalid_request" }, 400);
  const providerId = nihoIdOrNull((await context.params).providerId);
  if (!providerId) return noStoreJson({ error: "invalid_provider" }, 400);
  const body = await readBoundedJson(request, 2_048);
  if (!body.ok) return noStoreJson({ error: body.reason === "too_large" ? "too_large" : "invalid_request" }, body.reason === "too_large" ? 413 : 400);
  const input = closeInput(body.value);
  if (!input) return noStoreJson({ error: "invalid_request" }, 400);
  if (isHostMock()) return noStoreJson({ outcome: "CLOSED" });

  const repository = providerClosureRepository();
  if (!repository) return noStoreJson({ error: "not_found" }, 404);
  let session: Awaited<ReturnType<typeof readHostSession>>;
  try { session = await readHostSession(); }
  catch { return noStoreJson({ error: "closure_unavailable" }, 503); }
  if (!session || session.kind !== "experience") return noStoreJson({ error: "unauthenticated" }, 401);
  if (!recentlyAuthenticated(session, Date.now(), HOST_ACCOUNT_LIMITS.recentAuthenticationMinutes)) {
    const emailed = withQuery(HOST_EMAIL_SIGN_IN_PATH, { reauth: "1", next: CLOSE_RETURN });
    return noStoreJson({ error: "reauth", href: await reauthenticationHref(session.hostAccountId, CLOSE_RETURN).catch(() => emailed) }, 401);
  }

  try {
    const result = await repository.close({ providerId, hostAccountId: session.hostAccountId, ...input });
    switch (result.outcome) {
      case "CLOSED":
        await revokeClosedHostGoogle(providerId, result.sealedGoogleRefreshToken);
        return noStoreJson({ outcome: "CLOSED" });
      case "ALREADY_CLOSED":
        return noStoreJson({ outcome: "ALREADY_CLOSED" });
      case "BLOCKED":
        return noStoreJson({ error: "blocked", blockers: result.blockers }, 409);
      case "NAME_MISMATCH":
        return noStoreJson({ error: "name" }, 400);
    }
  } catch (error) {
    if (error instanceof StoreAccessDeniedError) return noStoreJson({ error: "forbidden" }, 403);
    if (error instanceof StoreValidationError) return noStoreJson({ error: "invalid_request" }, 400);
    const record = error && typeof error === "object" ? error as { code?: unknown } : {};
    console.error(JSON.stringify({ event: "host_closure_failed", ...(typeof record.code === "string" && /^[0-9A-Z]{5}$/.test(record.code) ? { code: record.code } : {}) }));
    return noStoreJson({ error: "closure_unavailable" }, 503);
  }
}
