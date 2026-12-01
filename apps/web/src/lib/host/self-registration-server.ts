import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "@/lib/config";
import { readExperienceHostSession } from "./accounts";
import { splitSecrets } from "./cookie-seal";
import { readRegistration } from "./server";
import type { ExperienceHostSession, HostRegistrationState } from "./session";

/*
 * 自分でホスト登録する (Epic #700, #708): who is registering. The screen (/host/start) and the API (POST /host/api/registration)
 * ask the same question of the same two cookies, so the answer lives here once:
 *
 * - a valid sealed registration cookie (NIHO verified a NIHO account no host account is bound to, within 30 minutes): `niho`;
 * - else the Experience session of a host account (a writer, a member of another host, or someone who already owns hosts):
 *   `account`, and the registration adds a host to the account they have. How many hosts one account may own is the store's
 *   rule (HOST_PROVIDER_OWNER_LIMIT, `owner-limit-reached`), not decided here (#709);
 * - else nobody: they sign in first.
 *
 * The cookie wins over a session: what NIHO just proved is who is registering, whoever else is signed in in this browser.
 */
export type RegistrationSource =
  | { readonly kind: "niho"; readonly registration: HostRegistrationState }
  | { readonly kind: "account"; readonly session: ExperienceHostSession };

export async function readRegistrationSource(cookies: { readonly registration: string | undefined; readonly session: string | undefined }, now = Date.now()): Promise<RegistrationSource | null> {
  const registration = readRegistration(cookies.registration, now);
  if (registration) return { kind: "niho", registration };
  const session = await readExperienceHostSession(cookies.session);
  if (!session) return null;
  return { kind: "account", session };
}

/*
 * 「どの身元で登録するか」の印（#890）。画面を描くとき、サーバーは、いま登録しようとしている人（登録 cookie の NIHO アカウント、
 * または、いまのセッションのホストアカウント）の印を作って画面に渡し、画面は送るときにそれを返す。サーバーは、送られたときの
 * 身元から作った印と一致するときだけ登録する。一致しないのは、画面を開いたあとに身元が変わったとき：
 *   - 画面を開いたのは NIHO のログイン（`n.`）なのに、いまは登録 cookie が無い（30 分で切れた）。残っていた別のアカウントのセッションに落ちて、
 *     黙ってそのアカウントにホストを足してはいけない（→ 時間切れ）。
 *   - 別のタブで、別のアカウントになった（→ アカウントが変わった）。
 * 印は、サーバーの秘密鍵による HMAC。NIHO user ID・ホストアカウント ID は取り出せず、推測もできない。同じ人なら、ログインし直しても同じ印になる
 * （入力をこのタブに残すときの持ち主の印にも使う）。
 */
const SUBJECT_PREFIX = { niho: "n.", account: "a." } as const;
const SUBJECT_HEX_LENGTH = 32;

function subjectId(source: RegistrationSource): string {
  return source.kind === "niho" ? source.registration.nihoUserId : source.session.hostAccountId;
}

function subjectDigest(secret: string, source: RegistrationSource): string {
  return createHmac("sha256", secret).update(`niho-experience/host-registration-subject/1\0${source.kind}\0${subjectId(source)}`).digest("hex").slice(0, SUBJECT_HEX_LENGTH);
}

export function registrationSubject(source: RegistrationSource): string {
  const [secret] = splitSecrets(config.hostSessionSecret);
  if (!secret) throw new Error("A host cookie secret is required");
  return `${SUBJECT_PREFIX[source.kind]}${subjectDigest(secret, source)}`;
}

export type SubjectCheck = "same" | "expired" | "changed";

/**
 * 画面を開いたときの印（`marker`）が、いまの身元のものか。`expired`＝画面を開いたときは NIHO のログインで、いまはそれが無い。
 * 古い鍵（回転中）で作った印も、同じ人なら一致とする。
 */
export function checkRegistrationSubject(source: RegistrationSource, marker: string): SubjectCheck {
  const kind = marker.startsWith(SUBJECT_PREFIX.niho) ? "niho" : marker.startsWith(SUBJECT_PREFIX.account) ? "account" : null;
  if (kind === null || marker.length !== 2 + SUBJECT_HEX_LENGTH) return kind === "niho" && source.kind !== "niho" ? "expired" : "changed";
  if (source.kind === kind) {
    const given = Buffer.from(marker.slice(2));
    for (const secret of splitSecrets(config.hostSessionSecret)) {
      const expected = Buffer.from(subjectDigest(secret, source));
      if (expected.length === given.length && timingSafeEqual(expected, given)) return "same";
    }
  }
  return kind === "niho" && source.kind !== "niho" ? "expired" : "changed";
}
