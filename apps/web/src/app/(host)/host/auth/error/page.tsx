import type { Metadata } from "next";
import { HostLoginLink } from "@/components/host/HostAppWindow";
import { hostButtonClass, HOST_HEADING } from "@/components/host/host-ui";
import { HOST_EMAIL_SIGN_IN_PATH, HOST_HOME_PATH, HOST_INTRO_PATH, HOST_LOGIN_PATH, HOST_REGISTER_LOGIN_PATH, LOGIN_ERROR_REASONS, hostInvitationLoginPath, hostPreparationLoginPath, invitationIdOrNull, preparationCaseIdOrNull, withQuery, type LoginErrorReason } from "@/lib/host/routes";
import { config } from "@/lib/config";
import { readHostSession, requireHostConsole } from "@/lib/host/server";

export const metadata: Metadata = { title: "ログインできませんでした" };

const MESSAGES: Record<LoginErrorReason, string> = {
  expired: "ログインの手続きが時間切れになりました（10 分）。もう一度、最初からお試しください。",
  state: "安全のため、ログインを中断しました。別のタブや古い画面から戻った場合に起こります。もう一度お試しください。",
  denied: "NIHO でログインが取り消されました。続けるには、もう一度ログインしてください。",
  rejected: "NIHO でのログインを確認できませんでした。もう一度お試しください。",
  unavailable: "NIHO に接続できませんでした。時間をおいてもう一度お試しください。",
  link: "このログインのリンクは使えません。リンクは送ってから 15 分間、1 回だけ、リンクをリクエストしたブラウザで使えます。期限が切れたか、すでに使われたか、別のブラウザ（メールのアプリの中のブラウザなど）で開いた場合に起こります。リクエストしたブラウザで、新しいリンクを送ってください。",
  unregistered: "このアカウントは、ホストに登録されていません。",
  suspended: "この NIHO アカウントの利用は停止されています。運営にお問い合わせください。",
  "writer-revoked": "現在、記事ライターの権限がありません。招待・権限の状態を確認してください。",
  "writer-unavailable": "記事ライターの権限を確認できませんでした。入力や下書きは変更せず、時間をおいてもう一度お試しください。",
  "invite-expired": "この招待のリンクは、期限が切れたか、新しい招待に置き換えられたため使えません。運営に、新しい招待を依頼してください。",
  "invite-used": "この招待のリンクは、すでに使われています。NIHO アカウントを結び付け済みなら、「NIHO アカウントでログイン」で入れます。",
  "invite-browser": "この招待のリンクは、別のブラウザで開かれています。最初にリンクを開いたブラウザで続けてください。メールのアプリの中のブラウザで開いたときは、そのブラウザで NIHO にログインしてください。",
  "invite-invalid": "この招待は使えません。リンクが正しくないか、期限が切れたか、別のブラウザで開いた場合に起こります。運営に、新しい招待を依頼してください。",
  "invite-in-use": "このアカウントは、すでに別のホストに結び付いているため、この招待には使えません。招待を受けたホストの NIHO アカウントで、もう一度ログインしてください。",
  "invite-has-identity": "この招待には、別の NIHO アカウントがすでに結び付いています。結び付けた NIHO アカウントでログインしてください。",
  "invite-unavailable": "NIHO でのログインを確認できませんでした。時間をおいて、もう一度お試しください。招待のリンクはまだ使えます。",
  unverified: "NIHO でログインした時刻を確認できませんでした。時間をおいて、もう一度お試しください。",
  "team-invite-expired": "この招待は、期限が切れたか、新しい招待に置き換えられています。招待した人に、もう一度招待してもらってください。",
  "team-invite-used": "この招待は、すでに使われています。参加が済んでいれば、ふつうにログインして入れます。",
  "team-invite-browser": "この招待は、最初に開いたブラウザでだけ続けられます。そのブラウザでもう一度開くか、招待した人にもう一度招待してもらってください。",
  "team-invite-invalid": "この招待のリンクは使えません。メールのリンクをもう一度開くか、招待した人に確かめてください。",
  "team-invite-mismatch": "このメールアドレスは、別の NIHO アカウントに結び付いています。いつも使っている NIHO アカウント（ログインの方法）でやり直してください。招待はまだ使えます。",
  "team-invite-unavailable": "いまは参加の手続きを終えられませんでした。時間をおいて、メールのリンクからもう一度お試しください。招待はまだ使えます。",
};

/** The invitation's reasons (Epic #591, #596): what to press next (nothing for a link that cannot be used any more). */
const INVITE_RETRY: Partial<Record<LoginErrorReason, { href: string; label: string }>> = {
  "invite-in-use": { href: withQuery(HOST_LOGIN_PATH, { invite: "1" }), label: "別の NIHO アカウントでやり直す" },
  "invite-used": { href: HOST_LOGIN_PATH, label: "NIHO アカウントでログイン" },
  "invite-has-identity": { href: HOST_LOGIN_PATH, label: "NIHO アカウントでログイン" },
  "invite-unavailable": { href: withQuery(HOST_LOGIN_PATH, { invite: "1" }), label: "もう一度ログイン" },
};

/** The team invitation's reasons (#636): what to press next, where the invitation can still be used or the person can just sign in. */
const TEAM_INVITE_RETRY: Partial<Record<LoginErrorReason, { href: string; label: string }>> = {
  "team-invite-used": { href: HOST_LOGIN_PATH, label: "NIHO アカウントでログイン" },
  "team-invite-mismatch": { href: withQuery(HOST_LOGIN_PATH, { teaminvite: "1" }), label: "別の NIHO アカウントでやり直す" },
  "team-invite-unavailable": { href: withQuery(HOST_LOGIN_PATH, { teaminvite: "1" }), label: "もう一度ログイン" },
};

/**
 * 招待の失敗のあとに何をするか（#869）。文（MESSAGES）が「何が起きたか」を言い、ここは「次に何をするか」。
 * 期限切れ・別のブラウザ・無効のとき、押せるものが何も無い行き止まりにしない：頼み直す相手、開き方、問い合わせ先を言う。
 */
const TEAM_INVITE_NEXT: Partial<Record<LoginErrorReason, string>> = {
  "team-invite-expired": "新しい招待が届いたら、そのメールのリンクを、使いたいブラウザで開いてください。",
  "team-invite-browser": "メールのアプリの中のブラウザで開いたときは、そのブラウザでもう一度開いてください。どのブラウザか分からないときは、招待した人にもう一度招待してもらい、届いたリンクを、使いたいブラウザで最初に開いてください。",
  "team-invite-invalid": "メールのリンクを、途中で切れないようにそのまま開き直してみてください。それでも開けないときは、招待した人にもう一度招待してもらってください。",
};

/** NIHO's public support address (the help page uses it too). No account or NIHO user ID is put in the link. */
const SUPPORT_HREF = "mailto:info@niho.life?subject=NIHO%20Travel%20%E3%83%9B%E3%82%B9%E3%83%88";

export default async function HostLoginErrorPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  requireHostConsole();
  const { reason, preparationCaseId: rawPreparationCaseId, invitationId: rawInvitationId } = await searchParams;
  const known = LOGIN_ERROR_REASONS.find((candidate) => candidate === reason) ?? "unavailable";
  let hasCurrentAccount = false;
  if (config.hostAccountsEnabled && config.hostNihoLoginEnabled) {
    try { hasCurrentAccount = (await readHostSession()) !== null; }
    catch { /* The error page still renders if the account store is unavailable. */ }
  }
  // Experience host accounts (ADR 0003): a sign-in that failed for any other reason is told as the store's outage.
  // With the NIHO account login the reasons are NIHO's own (below); with the emailed link only the link's reason is told.
  const message = config.hostAccountsEnabled && !config.hostNihoLoginEnabled && known !== "link" ? "ログインできませんでした。時間をおいてもう一度お試しください。" : MESSAGES[known];
  const preparationCaseId = preparationCaseIdOrNull(rawPreparationCaseId);
  const invitationId = invitationIdOrNull(rawInvitationId);
  const loginHref = invitationId ? hostInvitationLoginPath(invitationId) : preparationCaseId ? hostPreparationLoginPath(preparationCaseId) : HOST_LOGIN_PATH;
  // 「別の方法でやり直す」 asks NIHO for its account choice (#632), which it would skip for a host it knows.
  const switchAccount = config.nihoLoginPromptEnabled ? "1" : null;
  // An emailed link that did not open (the migration fallback) is asked for again on the email form, not at NIHO.
  const retryHref = known === "link" && config.hostNihoLoginEnabled ? withQuery(HOST_EMAIL_SIGN_IN_PATH, { method: "email" }) : loginHref;
  if (known.startsWith("team-invite-")) {
    const retry = TEAM_INVITE_RETRY[known];
    return (
      <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
        <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>招待を使えませんでした</h1>
        <p role="alert" className="mt-3 text-muted">{MESSAGES[known]}</p>
        {TEAM_INVITE_NEXT[known] ? <p className="mt-3 text-muted">{TEAM_INVITE_NEXT[known]}</p> : null}
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2">
          {retry ? <HostLoginLink href={retry.href} className={hostButtonClass("primary")}>{retry.label}</HostLoginLink> : null}
          {/* 招待した人に頼み直すのが先。連絡がつかないとき・うまく進まないときの問い合わせ先。 */}
          <a href={SUPPORT_HREF} className="text-action-sm inline-flex min-h-11 items-center text-muted underline underline-offset-4 hover:text-ink">NIHOに問い合わせ</a>
        </div>
      </main>
    );
  }
  if (known.startsWith("invite-")) {
    const listed = INVITE_RETRY[known];
    const retry = listed && known === "invite-in-use" ? { ...listed, href: withQuery(listed.href, { switch: switchAccount }) } : listed;
    return (
      <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
        <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>招待を使えませんでした</h1>
        <p role="alert" className="mt-3 text-muted">{MESSAGES[known]}</p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          {retry ? <HostLoginLink href={retry.href} className={hostButtonClass("primary")}>{retry.label}</HostLoginLink> : null}
          <a href={SUPPORT_HREF} className="text-action-sm  text-muted underline underline-offset-4 hover:text-ink">運営に問い合わせる</a>
        </div>
      </main>
    );
  }
  if (known === "unregistered" && config.hostNihoLoginEnabled) {
    // The sign-in worked at NIHO, but no host account is bound to that NIHO account (Epic #591). Nothing of Experience's
    // data was touched. The usual cause is a different method than the one the host was registered with (NIHO does not
    // join LINE, Google and Apple accounts by address), so it says that first, then how to try again and whom to ask.
    return (
      <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
        <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>このアカウントは、ホストに登録されていません</h1>
        <div role="note" className="mt-4 rounded-xl bg-warn-pale p-4 text-ink">
          <p className="text-body ">別の方法でログインしていませんか？</p>
          <p className="mt-1 text-muted">ホストの登録に使った NIHO アカウントで、もう一度お試しください。NIHO の画面で「別のアカウントで続ける」を選ぶと、ログインの方法を選び直せます。</p>
        </div>
        {/* Plain links: login is a route handler, and /host belongs to the traveler site's root. */}
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          {/* 「ホストとして登録」 (#708): with the flag, the NIHO account that came back is taken on to register. */}
          {config.hostSelfRegistrationEnabled ? <HostLoginLink href={HOST_REGISTER_LOGIN_PATH} className={hostButtonClass("primary")}>ホストとして登録</HostLoginLink> : null}
          <HostLoginLink href={withQuery(loginHref, { switch: switchAccount })} className={hostButtonClass(config.hostSelfRegistrationEnabled ? "secondary" : "primary")}>別の方法でやり直す</HostLoginLink>
          {hasCurrentAccount ? <a href={HOST_HOME_PATH} className={hostButtonClass("secondary")}>現在のアカウントで続ける</a> : null}
          <a href={SUPPORT_HREF} className="text-action-sm  text-muted underline underline-offset-4 hover:text-ink">運営に問い合わせる</a>
        </div>
      </main>
    );
  }
  return (
    <main id="main" className="mx-auto w-full max-w-xl px-4 py-16">
      <h1 className={["text-title", (`${HOST_HEADING} `)].filter(Boolean).join(" ")}>ログインできませんでした</h1>
      <p role="alert" className="mt-3 text-muted">{message}</p>
      {/* Plain links: login is a route handler, and /host belongs to the traveler site's root. */}
      <div className="mt-8 flex flex-wrap gap-3">
        <HostLoginLink href={retryHref} className={hostButtonClass("primary")}>{known === "link" ? "新しいリンクを送る" : "もう一度ログイン"}</HostLoginLink>
        {hasCurrentAccount ? <a href={HOST_HOME_PATH} className={hostButtonClass("secondary")}>現在のアカウントで続ける</a> : null}
        <a href={HOST_INTRO_PATH} className={hostButtonClass("secondary")}>体験の提供について</a>
      </div>
    </main>
  );
}
