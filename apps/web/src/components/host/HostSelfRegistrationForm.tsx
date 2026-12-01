"use client";

import { useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { requestNotificationAddress } from "@/host/actions";
import { HostContactLink } from "./HostContactLink";
import { hostButtonClass } from "./host-ui";
import {
  missingRegistrationFields,
  nameAfterKindChange,
  parseRegistrationDraft,
  REGISTRATION_DRAFT_KEY,
  REGISTRATION_EMAIL_MAX,
  REGISTRATION_MISSING_TEXT,
  REGISTRATION_NAME_MAX,
  registrationErrorCodeOrNull,
  registrationErrorMessage,
  serializeRegistrationDraft,
  type RegistrationDraft,
  type RegistrationErrorCode,
  type RegistrationErrorField,
  type RegistrationKind,
  type RegistrationMissingField,
} from "@/lib/host/self-registration-form";
import { HOST_LOGIN_PATH, HOST_REGISTRATION_API_PATH, HOST_REGISTER_LOGIN_PATH, HOST_TERMS_PATH } from "@/lib/host/routes";

/*
 * 登録画面 (/host/start, Epic #700, #708, #890) のフォーム。「どの名前で載せますか」: 個人として／会社・お店・団体として、掲載名、
 * 英語の掲載名、連絡用メールアドレス、ホスト規約への同意。個人のときだけ NIHO の表示名を掲載名の初期値にし、NIHOの連絡先メールを
 * メール欄の初期値にする（どちらも書き換えてよい。登録を押すまで何も保存しない）。送った結果の言葉は self-registration-form.ts。
 *
 * - どのアカウントで入っているか（名前）と、「登録するまで何も作られません。名前や種別は、あとで変えられます」を先に言う。
 * - 登録の手続きは 30 分で切れる。入力はこのタブ（sessionStorage）にだけ残し、ログインし直して戻ったときに元へ戻す。
 * - 足りないものは、押したときに、欄の下に名指しで言う（ボタンを押せなくして黙らない）。
 * - 登録できたら、確認のメールが向かっていることを言い、「もう一度送る」を出してから体験へ進む。
 */

const INPUT = "text-body min-h-12 w-full rounded-xl border border-line-strong bg-canvas px-3 ";

type Failure = { code: RegistrationErrorCode; field?: RegistrationErrorField; limit?: number };
type Registered = { redirect: string; providerId: string | null; email: string; confirmation: boolean };

/** このタブに残してあった入力。最初の読み取りだけを持つ（以降の書き込みで、フォームが作り直されないように）。 */
let remembered: string | null | undefined;
function rememberedRaw(): string | null {
  if (remembered === undefined) {
    try { remembered = window.sessionStorage.getItem(REGISTRATION_DRAFT_KEY); }
    catch { remembered = null; }
  }
  return remembered;
}
function writeDraft(draft: RegistrationDraft | null) {
  try {
    const raw = draft ? serializeRegistrationDraft(draft) : null;
    if (raw === null) window.sessionStorage.removeItem(REGISTRATION_DRAFT_KEY);
    else window.sessionStorage.setItem(REGISTRATION_DRAFT_KEY, raw);
  } catch {
    // 残せなくても、登録はできる。
  }
}
const noSubscription = () => () => undefined;

function providerIdOf(redirect: string): string | null {
  try { return new URL(redirect, "https://site.invalid").searchParams.get("providerId"); }
  catch { return null; }
}

interface FormProps {
  /** 画面に出す、いま入っている NIHO アカウントの名前（無ければ「NIHO アカウント」）。 */
  accountName: string;
  nihoDisplayName: string | null;
  nihoNotificationEmail: string | null;
  termsVersion: string;
  mode: "niho" | "account";
  /** 「やめて戻る」の行き先。 */
  quitHref: string;
  /**
   * 「どの身元で登録するか」の印（サーバーが画面を描くときに渡す HMAC。registrationSubject）。送るときに返し、サーバーは、いまの身元の印と一致するときだけ登録する。
   * 入力をこのタブに残すときの持ち主の印でもある（表示名は同名・名前なしで重なるので使わない）。
   */
  subject: string;
}

export function HostSelfRegistrationForm(props: FormProps) {
  // サーバーで描いた最初の画面は空の入力。ブラウザで、このタブに残してあった入力があれば、フォームをそれで作り直す。
  const raw = useSyncExternalStore(noSubscription, rememberedRaw, () => null);
  const draft = parseRegistrationDraft(raw, props.subject);
  return <RegistrationFields key={draft ? "restored" : "fresh"} {...props} restored={draft} />;
}

function RegistrationFields({ accountName, nihoDisplayName, nihoNotificationEmail, termsVersion, mode, quitHref, subject, restored }: FormProps & { restored: RegistrationDraft | null }) {
  const ids = useId();
  const [kind, setKind] = useState<RegistrationKind>(restored?.kind ?? "PERSON");
  const [name, setName] = useState(restored?.name ?? nihoDisplayName ?? "");
  const nameEdited = useRef(restored !== null);
  const [nameEn, setNameEn] = useState(restored?.nameEn ?? "");
  const [email, setEmail] = useState(restored?.email ?? nihoNotificationEmail ?? "");
  const [emailEdited, setEmailEdited] = useState(restored !== null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [registered, setRegistered] = useState<Registered | null>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const emailField = useRef<HTMLInputElement>(null);
  const termsField = useRef<HTMLInputElement>(null);

  // 入力は、このタブにだけ残す。書くのは、書き換えたときだけ（開いたときに初期値で、残してあった入力を上書きしない：画面を開いた直後の描き直しで
  // 残してあった入力に切り替わる前に、子が先に動くため）。
  const remember = (next: Partial<{ kind: RegistrationKind; name: string; nameEn: string; email: string }>) => {
    writeDraft({ kind: next.kind ?? kind, name: next.name ?? name, nameEn: next.nameEn ?? nameEn, email: next.email ?? email, account: subject });
  };

  const chooseKind = (next: RegistrationKind) => {
    const nextName = nameAfterKindChange(next, nihoDisplayName, { name, edited: nameEdited.current });
    setKind(next);
    setName(nextName);
    remember({ kind: next, name: nextName });
  };

  const missing = missingRegistrationFields({ name, email, agreed });
  const missingText = (field: RegistrationMissingField) => attempted && missing.includes(field) ? REGISTRATION_MISSING_TEXT[field] : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    // 足りないものがあれば、送らずに、欄の下に名指しで言い、いちばん上の欄へ移る。
    if (missing.length > 0) {
      setAttempted(true);
      const first = missing[0];
      (first === "name" ? nameField : first === "email" ? emailField : termsField).current?.focus();
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const response = await fetch(HOST_REGISTRATION_API_PATH, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          providerKind: kind,
          publicDisplayName: name.trim(),
          publicDisplayNameEn: nameEn.trim() === "" ? null : nameEn.trim(),
          notificationEmail: email.trim(),
          hostTermsVersion: termsVersion,
          termsAccepted: agreed,
          registrationFor: subject,
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.ok && typeof body === "object" && body !== null && typeof (body as { redirect?: unknown }).redirect === "string") {
        const answer = body as { redirect: string; confirmation?: unknown };
        // Only this site's own page: a path, never a URL.
        const redirect = answer.redirect.startsWith("/") && !answer.redirect.startsWith("//") ? answer.redirect : "/host/home";
        writeDraft(null);
        // 確認のメールが向かっているなら、それを言ってから進む（届かないときの「もう一度送る」つき）。
        if (answer.confirmation === "sent") {
          setRegistered({ redirect, providerId: providerIdOf(redirect), email: email.trim(), confirmation: true });
          return;
        }
        window.location.assign(redirect);
        return;
      }
      const error = typeof body === "object" && body !== null ? (body as { error?: { code?: unknown; field?: unknown; limit?: unknown } }).error : undefined;
      const code = registrationErrorCodeOrNull(error?.code) ?? "UNAVAILABLE";
      const field = error?.field === "name" || error?.field === "nameEn" || error?.field === "email" || error?.field === "terms" ? error.field : undefined;
      setFailure({ code, ...(field ? { field } : {}), ...(typeof error?.limit === "number" ? { limit: error.limit } : {}) });
    } catch {
      setFailure({ code: "UNAVAILABLE" });
    } finally {
      setBusy(false);
    }
  }

  if (registered) return <RegisteredNotice {...registered} />;

  const message = failure ? registrationErrorMessage(failure.code, { ...(failure.limit ? { limit: failure.limit } : {}) }) : null;
  const under = (field: RegistrationErrorField) => (failure?.field === field && message ? <p id={`${ids}-${field}-error`} role="alert" className="text-body  text-danger">{message}</p> : null);
  const describedBy = (field: RegistrationErrorField, help?: string) => [failure?.field === field && message ? `${ids}-${field}-error` : null, help ?? null].filter(Boolean).join(" ") || undefined;
  const business = kind === "BUSINESS";
  const nameMissing = missingText("name");
  const emailMissing = missingText("email");
  const termsMissing = missingText("terms");

  return (
    <form onSubmit={submit} noValidate className="text-left">
      {mode === "niho" ? (
        <div className="rounded-2xl border border-line bg-canvas px-3.5 py-3 text-body text-muted">
          <p>
            <b className="font-strong text-ink [overflow-wrap:anywhere]">{accountName}</b> でログインしています。
            <a href={HOST_REGISTER_LOGIN_PATH + "&switch=1"} className="text-action ml-1  text-moss underline underline-offset-4">別のアカウントで続ける</a>
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-line bg-canvas px-3.5 py-3 text-body text-muted">
          <p><b className="font-strong text-ink [overflow-wrap:anywhere]">{accountName}</b> のアカウントに、ホストをもう 1 つ足します。</p>
        </div>
      )}
      <p className="mt-3 text-meta text-muted">登録するまで、何も作られません。名前や種別は、あとで変えられます。</p>
      {mode === "niho" ? <p className="mt-1 text-meta text-muted">登録の手続きは 30 分で切れます。書いた内容は、このタブに残ります。</p> : null}

      <fieldset className="mt-5">
        <legend className="text-label ">どの名前で載せますか</legend>
        <div className="mt-2.5 grid gap-2.5">
          {([
            ["PERSON", "個人として", "あなたの名前や活動名で載せます。"],
            ["BUSINESS", "会社・お店・団体として", "屋号や会社名で載せます。あなたはこのホストのオーナーになります。"],
          ] as const).map(([value, title, detail]) => (
            <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-2xl border-[1.5px] p-3.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-moss ${kind === value ? "border-moss bg-leaf-pale" : "border-line-strong bg-canvas"}`}>
              <input type="radio" name="providerKind" value={value} checked={kind === value} onChange={() => chooseKind(value)} className="mt-1 size-[18px] accent-moss" />
              <span><b className="block">{title}</b><span className="text-meta text-muted">{detail}</span></span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="mt-5 grid gap-1.5">
        <label htmlFor={`${ids}-name`} className="text-label ">掲載名<span className="ml-1.5 text-meta  text-warn">必須</span>
          {!business && mode === "niho" && nihoDisplayName !== null && name === nihoDisplayName ? <span className="ml-2 rounded-full bg-leaf-pale px-2 py-0.5 text-caption  text-moss">NIHO のプロフィールから</span> : null}
        </label>
        <input
          ref={nameField} id={`${ids}-name`} name="publicDisplayName" value={name} maxLength={REGISTRATION_NAME_MAX} autoComplete="off" required
          placeholder={business ? "例：葉山クラフト" : "例：森 ゆき"}
          aria-invalid={failure?.field === "name" || nameMissing !== null || undefined} aria-describedby={[nameMissing ? `${ids}-name-missing` : null, describedBy("name", `${ids}-name-help`)].filter(Boolean).join(" ") || undefined}
          onChange={(event) => { nameEdited.current = true; setName(event.target.value); remember({ name: event.target.value }); }}
          className={INPUT}
        />
        {nameMissing ? <p id={`${ids}-name-missing`} role="alert" className="text-body  text-danger">{nameMissing}</p> : null}
        {under("name")}
        <p id={`${ids}-name-help`} className="text-meta text-muted">
          {business ? "お店や会社の、ふだん呼ばれている名前。法人の正式名は、予約の受付を始めるときに販売者情報で入れます。" : "本名でも、活動名でもかまいません。"}
        </p>
      </div>

      <div className="mt-4 grid gap-1.5">
        <label htmlFor={`${ids}-name-en`} className="text-label ">英語の掲載名<span className="ml-1.5 text-meta  text-muted">任意</span></label>
        <input
          id={`${ids}-name-en`} name="publicDisplayNameEn" value={nameEn} maxLength={REGISTRATION_NAME_MAX} autoComplete="off" lang="en"
          placeholder={business ? "例：Hayama Craft" : "例：Yuki Mori"}
          aria-invalid={failure?.field === "nameEn" || undefined} aria-describedby={describedBy("nameEn", `${ids}-name-en-help`)}
          onChange={(event) => { setNameEn(event.target.value); remember({ nameEn: event.target.value }); }}
          className={INPUT}
        />
        {under("nameEn")}
        <p id={`${ids}-name-en-help`} className="text-meta text-muted">空なら、英語のページにも上の名前を出します。</p>
      </div>

      <div className="mt-4 grid gap-1.5">
        <label htmlFor={`${ids}-email`} className="text-label ">連絡用メールアドレス<span className="ml-1.5 text-meta  text-warn">必須</span>
          {mode === "niho" && nihoNotificationEmail !== null && !emailEdited && email === nihoNotificationEmail ? <span className="ml-2 rounded-full bg-leaf-pale px-2 py-0.5 text-caption  text-moss">NIHOのプロフィールから</span> : null}
        </label>
        <input
          ref={emailField} id={`${ids}-email`} name="notificationEmail" type="email" value={email} maxLength={REGISTRATION_EMAIL_MAX} autoComplete="email" inputMode="email" spellCheck={false} required
          placeholder="you@example.com"
          aria-invalid={failure?.field === "email" || emailMissing !== null || undefined} aria-describedby={[emailMissing ? `${ids}-email-missing` : null, describedBy("email", `${ids}-email-help`)].filter(Boolean).join(" ") || undefined}
          onChange={(event) => { setEmailEdited(true); setEmail(event.target.value); remember({ email: event.target.value }); }}
          className={INPUT}
        />
        {emailMissing ? <p id={`${ids}-email-missing`} role="alert" className="text-body  text-danger">{emailMissing}</p> : null}
        {under("email")}
        <p id={`${ids}-email-help`} className="text-meta text-muted">予約や相談のお知らせに使います。登録のあと、届く確認メールで連絡先を確認すると、体験のページを公開できます。</p>
      </div>

      <div className="mt-5">
        <label className="flex items-start gap-2.5 text-label">
          <input ref={termsField} type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} aria-invalid={termsMissing !== null || undefined} aria-describedby={[termsMissing ? `${ids}-terms-missing` : null, describedBy("terms")].filter(Boolean).join(" ") || undefined} className="mt-0.5 size-5 shrink-0 accent-moss" />
          <span>
            <a href={HOST_TERMS_PATH} target="_blank" rel="noreferrer" className="text-action  text-moss underline underline-offset-4">ホスト規約</a>
            と
            <a href="/privacy" target="_blank" rel="noreferrer" className="text-action  text-moss underline underline-offset-4">プライバシーポリシー</a>
            に同意します
          </span>
        </label>
        <div className="mt-1.5">
          {termsMissing ? <p id={`${ids}-terms-missing`} role="alert" className="text-body  text-danger">{termsMissing}</p> : null}
          {under("terms")}
        </div>
      </div>

      {message && !failure?.field ? (
        <div role="alert" className="mt-5 rounded-xl bg-warn-pale p-3 text-body text-ink">
          <p>{message}</p>
          <p className="mt-2 flex flex-wrap items-center gap-x-5">
            {failure?.code === "ALREADY_REGISTERED" ? <a href={HOST_LOGIN_PATH} className="text-action  text-moss underline underline-offset-4">ログイン</a> : null}
            {failure?.code === "REGISTRATION_EXPIRED" ? <a href={`${HOST_REGISTER_LOGIN_PATH}&switch=1`} className="text-action  text-moss underline underline-offset-4">ログインし直す</a> : null}
            {failure?.code === "TERMS_CHANGED" || failure?.code === "ACCOUNT_CHANGED" ? <button type="button" onClick={() => window.location.reload()} className="text-action  text-moss underline underline-offset-4">画面を読み込み直す</button> : null}
            <HostContactLink />
          </p>
        </div>
      ) : null}

      <button type="submit" disabled={busy} className={hostButtonClass("primary", "mt-6 w-full disabled:cursor-wait disabled:opacity-50")}>
        {busy ? "登録しています…" : "登録する"}
      </button>
      <p className="mt-4 flex flex-wrap items-center justify-center gap-x-6 text-center">
        <a href={quitHref} onClick={() => writeDraft(null)} className="text-action inline-flex min-h-11 items-center text-muted underline underline-offset-4 hover:text-ink">やめて戻る</a>
        <HostContactLink />
      </p>
    </form>
  );
}

/** 登録できた：確認のメールが向かっていること、届かないときの「もう一度送る」、体験へ進む。 */
function RegisteredNotice({ redirect, providerId, email }: Registered) {
  const [resend, setResend] = useState<{ busy: boolean; text: string | null; ok: boolean }>({ busy: false, text: null, ok: true });
  const sendAgain = async () => {
    if (!providerId || resend.busy) return;
    setResend({ busy: true, text: null, ok: true });
    try {
      const result = await requestNotificationAddress({ providerId, email });
      // 「送りました」と言うのは、確認の依頼が実際に残ったとき（依頼中のアドレスがあるとき）だけ。すでに確認済みなど、送っていないときは、その理由の文を言う。
      const sent = result.ok && result.address.pending !== null && result.address.pending.toLowerCase() === email.toLowerCase();
      setResend({ busy: false, text: sent ? `${email} へ、もう一度確認のメールを送りました。` : result.message, ok: result.ok });
    } catch {
      setResend({ busy: false, text: "いまは送れませんでした。時間をおいて、もう一度お試しください。", ok: false });
    }
  };
  return (
    <div className="text-left">
      <h2 className="text-section">登録できました</h2>
      <p role="status" className="mt-3 text-body [overflow-wrap:anywhere]"><b className="font-strong">{email}</b> へ確認のメールを送りました。</p>
      <p className="mt-2 text-body text-muted">メールのボタンで連絡先を確認すると、体験のページを公開できます。メールは 24 時間のあいだ、1 回だけ使えます。</p>
      <button type="button" onClick={() => window.location.assign(redirect)} className={hostButtonClass("primary", "mt-6 w-full")}>体験のページをつくる</button>
      <div className="mt-4 text-center">
        {providerId ? <button type="button" disabled={resend.busy} onClick={() => void sendAgain()} className="text-action inline-flex min-h-11 items-center text-moss underline underline-offset-4 disabled:opacity-50">{resend.busy ? "送っています…" : "メールが届かないとき：もう一度送る"}</button> : null}
        {resend.text ? <p role={resend.ok ? "status" : "alert"} className={`text-body ${resend.ok ? "text-muted" : "text-danger"}`}>{resend.text}</p> : null}
      </div>
    </div>
  );
}
