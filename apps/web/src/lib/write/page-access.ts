import "server-only";
import { redirect } from "next/navigation";
import { hostAccountDisplay } from "@/lib/host/account-display-server";
import { hostReturnPathOrNull, withQuery } from "@/lib/host/routes";
import { readHostSession } from "@/lib/host/server";
import { loadWriteContext, type WriteContext } from "./server";

type WritePageContext = WriteContext & { readonly account: { readonly displayName: string; readonly iconUrl: string | null; readonly fallbackIconUrl?: string | null } };
export type WritePageAccess =
  | { readonly ok: true; readonly context: WritePageContext }
  | { readonly ok: false; readonly reason: "forbidden" | "preparing" | "unavailable" };

const EXPERIENCE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function writeExperienceQuery(query: Record<string, string | string[] | undefined>):
  | { readonly ok: true; readonly experience: string | null }
  | { readonly ok: false } {
  if (Object.keys(query).some((key) => key !== "experience")) return { ok: false };
  const value = query.experience;
  if (value === undefined) return { ok: true, experience: null };
  return typeof value === "string" && value.length <= 160 && EXPERIENCE_SLUG.test(value)
    ? { ok: true, experience: value }
    : { ok: false };
}

const WRITE_AS = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** `/write/new` の query（#927）：`experience`（体験から来たとき）と `as`（書く名義：`writer`、またはホストの ID）。ほかは受け付けない。 */
export function writeNewQuery(query: Record<string, string | string[] | undefined>):
  | { readonly ok: true; readonly experience: string | null; readonly as: string | null }
  | { readonly ok: false } {
  const { as, ...rest } = query;
  const experience = writeExperienceQuery(rest);
  if (!experience.ok) return { ok: false };
  if (as === undefined) return { ok: true, experience: experience.experience, as: null };
  return typeof as === "string" && WRITE_AS.test(as) ? { ok: true, experience: experience.experience, as } : { ok: false };
}

/** Pages cannot rotate cookies while rendering, so auth/migration goes through the fixed /host bridge. */
export async function loadWritePageAccess(returnPath: string): Promise<WritePageAccess> {
  const safeReturn = hostReturnPathOrNull(returnPath) ?? "/write";
  const loaded = await loadWriteContext();
  if (loaded.ok) {
    let session: Awaited<ReturnType<typeof readHostSession>> = null;
    try { session = await readHostSession(); } catch { /* current OWNER resolution above remains authoritative */ }
    // The same name and photo as the host console shows (#859), and by the same call: NIHO's at sign-in, else the person's own profile at their hosts in the
    // order of the console's list (all of them, whatever the role: not the OWNER-only list the article operations are checked against), else the neutral
    // 「NIHO アカウント」. What is allowed to write is still `loaded.value`'s; this only names the person.
    let account: WritePageContext["account"] = { displayName: "", iconUrl: null };
    if (session) {
      try { account = await hostAccountDisplay(session); }
      catch { account = { displayName: session.displayName, iconUrl: session.iconUrl }; }
    }
    return { ok: true, context: { ...loaded.value, account } };
  }
  if (loaded.response.status === 401) redirect(withQuery("/host/auth/write-bridge", { returnTo: safeReturn }));
  if (loaded.response.status === 403) return { ok: false, reason: "forbidden" };
  try {
    const body = await loaded.response.clone().json() as { error?: string };
    if (body.error === "write_not_ready") return { ok: false, reason: "preparing" };
  } catch { /* malformed internal response remains unavailable */ }
  return { ok: false, reason: "unavailable" };
}
