import { StoreAccessDeniedError, StoreConflictError, StoreNotFoundError, StoreValidationError } from "@niho-experience/experience-store";
import { config } from "@/lib/config";
import { adminJson, adminMutationAllowed, isAdminHttp, loadAdminHttpSession } from "@/lib/admin/server";
import { officeThreads } from "@/lib/experience/store-server";
import { readBoundedJson } from "@/lib/read-bounded-json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BODY_LIMIT = 8 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/*
 * NIHO's office inbox for the threads the host does not handle (#507): the guest's questions and booking messages of NIHOサポート 15%. The Admin
 * console's own sign-in on every call (loadAdminHttpSession) and the Admin origin for POSTs, as 取消と返金 (../route.ts). GET lists the threads waiting
 * for an answer, or reads one (`?threadId=`); POST answers a pre-booking question (a booking's thread is answered with the booking's CONTACT_GUEST
 * command there). The host's routes never reach these threads: the store filters on the thread's handler.
 */

const enabled = () => config.guestBookingEnabled && isAdminHttp();

function failure(error: unknown): Response {
  if (error instanceof StoreConflictError) return adminJson({ error: "conflict" }, 409);
  if (error instanceof StoreNotFoundError) return adminJson({ error: "not_found" }, 404);
  if (error instanceof StoreValidationError) return adminJson({ error: "invalid_input" }, 400);
  if (error instanceof StoreAccessDeniedError) return adminJson({ error: "forbidden" }, 403);
  console.error("Experience office messages failed", { error: error instanceof Error ? error.name : typeof error });
  return adminJson({ error: "unavailable" }, 503);
}

async function signedIn() {
  const loaded = await loadAdminHttpSession();
  if (loaded.status === "ok") return { ok: true as const, actor: { nihoUserId: loaded.actor.id } };
  return { ok: false as const, response: adminJson({ error: loaded.status === "error" ? "unavailable" : "unauthenticated" }, loaded.status === "error" ? 503 : 401) };
}

export async function GET(request: Request): Promise<Response> {
  if (!enabled()) return adminJson({ error: "not_found" }, 404);
  const url = new URL(request.url);
  const keys = [...url.searchParams.keys()];
  const threadId = url.searchParams.get("threadId");
  if (keys.some((key) => key !== "threadId") || keys.length > 1 || (threadId !== null && !UUID.test(threadId))) return adminJson({ error: "invalid_input" }, 400);
  const session = await signedIn();
  if (!session.ok) return session.response;
  const threads = officeThreads();
  if (!threads) return adminJson({ error: "unavailable" }, 503);
  try {
    return adminJson(threadId === null ? { threads: await threads.inbox({ limit: 100 }) } : { thread: await threads.get(threadId) });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!enabled()) return adminJson({ error: "not_found" }, 404);
  if (!adminMutationAllowed(request)) return adminJson({ error: "forbidden" }, 403);
  if (new URL(request.url).search || request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    return adminJson({ error: "invalid_input" }, 400);
  }
  const session = await signedIn();
  if (!session.ok) return session.response;
  let body: Record<string, unknown>;
  try {
    const value = await readBoundedJson(request, BODY_LIMIT);
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("shape");
    body = value as Record<string, unknown>;
  } catch {
    return adminJson({ error: "invalid_input" }, 400);
  }
  const keys = ["threadId", "commandId", "message"];
  if (Object.keys(body).length !== keys.length || !keys.every((key) => Object.hasOwn(body, key))
    || typeof body.threadId !== "string" || !UUID.test(body.threadId) || typeof body.commandId !== "string" || !UUID_V4.test(body.commandId)
    || typeof body.message !== "string") return adminJson({ error: "invalid_input" }, 400);
  const threads = officeThreads();
  if (!threads) return adminJson({ error: "unavailable" }, 503);
  try {
    const result = await threads.replyToQuestion(session.actor, body.threadId, { commandId: body.commandId, message: body.message });
    return adminJson({ outcome: "REPLY_SENT", repeated: result.repeated });
  } catch (error) {
    return failure(error);
  }
}
