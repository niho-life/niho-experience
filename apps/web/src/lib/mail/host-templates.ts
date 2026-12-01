import "server-only";
import { otaSiteLabel } from "@/host/ota-sites";
import { hostPushLines, whenJa, type HostPushEvent } from "@/lib/host/push/payload";
import { HOST_INVITE_PATH, HOST_LOGIN_LINK_PATH, HOST_NOTIFICATION_EMAIL_PATH, HOST_SETTINGS_PATH, HOST_TEAM_INVITE_PATH, hostPayoutSettingsPath } from "@/lib/host/routes";
import { absolute, mail, oneLine, type MailBlock, type RenderedMail } from "./templates";

/*
 * The emails hosts get from this site (#194, owner decision 2026-11-01): Japanese, like the host console, in the same plain
 * text and minimal HTML as the guests' (no images, tracking or remote resources; absolute links only). A booking's email says
 * what its push says, no more: the site it came from, the experience, the time, an OTA guest's name and the party size, with
 * a link into /host. Never a guest's contact, an amount or a site's IDs.
 */

const NOTIFICATION_SETTINGS = `${HOST_SETTINGS_PATH}#settings-notification`;

const SETTINGS_LEAD = "宛先と届く通知は、ホストの画面の「設定 › 通知」で変えられます。";
const REPLY: MailBlock = { kind: "p", text: "このメールに返信すると NIHO サポートに届きます。" };

/**
 * 「{OTA} で新しい予約：{体験} {日時}」 and the like: the push's words for the same booking (`event`, the push the job would
 * send), and the link the push opens. An OTA booking adds where its cancellations, refunds and messages are handled.
 */
export function hostBookingEmail(event: HostPushEvent, options: { readonly siteUrl: string }): RenderedMail {
  if (event.assignment) return hostAssignmentEmail(event, options);
  const lines = hostPushLines(event);
  const site = event.ota ? otaSiteLabel(event.ota.site) : null;
  const rows: (readonly [string, string])[] = [
    ...(site ? [["予約サイト", site] as const] : [["予約", "体験サイト"] as const]),
    ...(lines.experience ? [["体験", lines.experience] as const] : []),
    ...(lines.when ? [[event.ota?.change === "RESCHEDULED" || event.moved ? "日時（変更前 → 変更後）" : "日時", lines.when] as const] : []),
    ...(lines.guest ? [["予約者", `${oneLine(lines.guest)} 様`] as const] : []),
    ...(lines.seats ? [["人数", lines.seats] as const] : []),
  ];
  const lead = event.ota
    ? event.ota.change === "NEW" ? `${site} で新しい予約がありました。` : event.ota.change === "CANCELLED" ? `${site} の予約が取り消されました。` : `${site} の予約の日時が変わりました。`
    : event.moved ? "予約者が予約日時を変更しました。"
    : event.kind === "CANCELLATION" ? "このサイトで受けた予約が取り消されました。" : "このサイトで新しい予約を受けました。";
  const subject = [lines.title, [lines.experience, event.ota?.change === "RESCHEDULED" ? whenJa(event.startsAt) : lines.when].filter(Boolean).join(" ")].filter(Boolean).join("：");
  return mail(subject, [
    { kind: "p", text: lead },
    { kind: "facts", rows },
    {
      kind: "link",
      lead: event.ota ? "予約者の連絡先と予約サイトの予約番号は、ホストの画面で確かめられます。" : "予約の内容は、ホストの画面で確かめられます。",
      label: "予約を開く",
      href: absolute(options.siteUrl, event.url),
    },
    ...(site ? [{ kind: "p", text: `取消・返金・予約者とのやりとりは ${site} で行ってください。` } as const] : []),
    { kind: "link", lead: SETTINGS_LEAD, label: "設定 › 通知", href: absolute(options.siteUrl, NOTIFICATION_SETTINGS) },
    REPLY,
  ], "ja");
}

/**
 * 担当を募る (#535): a NIHO-managed request needs someone to take its occurrence. It says what the push says and where 対応する
 * is. Never the guest, an amount or who else was asked; it does not say the request is approved or paid.
 */
function hostAssignmentEmail(event: HostPushEvent, options: { readonly siteUrl: string }): RenderedMail {
  const lines = hostPushLines(event);
  const rows: (readonly [string, string])[] = [
    ["受け方", "NIHO で受けた申込"],
    ...(lines.experience ? [["体験", lines.experience] as const] : []),
    ...(lines.when ? [["日時", lines.when] as const] : []),
    ...(lines.seats ? [["人数", lines.seats] as const] : []),
  ];
  const subject = [lines.title, [lines.experience, lines.when].filter(Boolean).join(" ")].filter(Boolean).join("：");
  return mail(subject, [
    { kind: "p", text: "担当できる方を募っています。行ける方は、ホストの画面で「対応する」を押してください。先に押した1人が担当になります。" },
    { kind: "facts", rows },
    { kind: "link", lead: "担当になっても、予約者への承認・支払いの案内・予約の確定は NIHO が行います。予約者には担当者は知らされません。", label: "予約を開く", href: absolute(options.siteUrl, event.url) },
    { kind: "link", lead: SETTINGS_LEAD, label: "設定 › 通知", href: absolute(options.siteUrl, NOTIFICATION_SETTINGS) },
    REPLY,
  ], "ja");
}

/** Non-booking host notifications use the same parsed event and minimum facts as Web Push. */
export function hostNotificationEmail(event: HostPushEvent, options: { readonly siteUrl: string }): RenderedMail {
  const lines = hostPushLines(event);
  const rows: (readonly [string, string])[] = [
    ...(lines.experience ? [["体験", lines.experience] as const] : []),
    ...(lines.when ? [["日時", lines.when] as const] : []),
    ...(lines.seats ? [["人数", lines.seats] as const] : []),
  ];
  return mail(lines.title, [
    { kind: "p", text: event.note ?? lines.title },
    ...(rows.length ? [{ kind: "facts", rows } as const] : []),
    { kind: "link", lead: "内容はホストの画面で確認できます。", label: "ホストの画面を開く", href: absolute(options.siteUrl, event.url) },
    { kind: "link", lead: SETTINGS_LEAD, label: "設定 › 通知", href: absolute(options.siteUrl, NOTIFICATION_SETTINGS) },
    REPLY,
  ], "ja");
}

const JST = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/**
 * 「ログインのリンク」 (Experience host accounts, ADR 0003): `/host/auth/open#t=<token>`, the token in the fragment only.
 * It works once, until `expiresAt` (15 minutes), and only in the browser that asked for it: the email says so, and how to
 * get it there when the mail app opens links in its own browser. Someone else may have typed the address: nothing
 * happens unless the link is opened in the browser that asked.
 */
export function hostLoginLinkEmail(input: { readonly siteUrl: string; readonly token: string; readonly expiresAt: string; readonly minutes: number }): RenderedMail {
  const until = JST.format(new Date(input.expiresAt));
  return mail("NIHO Travel ホストへのログイン", [
    { kind: "p", text: "NIHO Travel ホストにログインするためのリンクです。" },
    {
      kind: "link",
      lead: `リンクは ${until} まで（${input.minutes} 分間）、1 回だけ使えます。リンクは、リクエストしたブラウザで開いてください。`,
      label: "ログインする",
      href: `${absolute(input.siteUrl, HOST_LOGIN_LINK_PATH)}#t=${encodeURIComponent(input.token)}`,
    },
    { kind: "p", text: "メールのアプリの中でリンクが開いたときは、リンクをコピーして、リクエストしたブラウザに貼り付けてください。" },
    { kind: "p", text: "心当たりがなければ、このメールは無視してください。リクエストしたブラウザで開かない限り、ログインはされません。" },
    REPLY,
  ], "ja");
}

/** For an invited person with no NIHO account yet: NIHO's confirmation after sign-up asks them to switch accounts (#696). */
const NEW_ACCOUNT_GUIDE = "NIHO アカウントをお持ちでない方は、ログインの画面で作れます。作った直後の確認画面で「いつもと別の方法を選んでいませんか？」と出たときは、はじめて作ったのであれば「このまま接続する」を選んでください。";

/**
 * 「NIHO Travel ホストへのご招待」 (Epic #591, #596): the link that binds the host's NIHO account to the host account ops
 * registered (`/host/auth/invite#t=<token>`; the token in the fragment only). It works until `expiresAt`, once, in the
 * browser that opens it first. The email says which NIHO account to sign in with and what to do when a mail app opens the link.
 */
export function hostInvitationEmail(input: { readonly siteUrl: string; readonly token: string; readonly expiresAt: string }): RenderedMail {
  const until = JST.format(new Date(input.expiresAt));
  return mail("NIHO Travel ホストへのご招待", [
    { kind: "p", text: "NIHO Travel ホストを、NIHO アカウントでご利用いただけるようにするための招待です。" },
    {
      kind: "link",
      lead: `下のリンクを開いて、NIHO にログインしてください。NIHO アカウントをお持ちの方は、いつも使っているログインの方法でお願いします。リンクは ${until} まで、1 回だけ使えます。最初にリンクを開いたブラウザで続けてください。`,
      label: "NIHO アカウントでログインする",
      href: `${absolute(input.siteUrl, HOST_INVITE_PATH)}#t=${encodeURIComponent(input.token)}`,
    },
    { kind: "p", text: NEW_ACCOUNT_GUIDE },
    { kind: "p", text: "メールのアプリの中でリンクが開いたときは、そのブラウザのままログインを続けてください。別のブラウザで開き直すと、使えなくなります。" },
    { kind: "p", text: "心当たりがなければ、このメールは無視してください。" },
    REPLY,
  ], "ja");
}

/**
 * 「メンバーへのご招待」 (#636): a provider's OWNER invited this address to run the provider with them as a 共同ホスト. The link is
 * `/host/auth/team-invite#t=<token>` (the token in the fragment only); it works until `expiresAt`, once, in the browser that
 * opens it first. It says what a 共同ホスト may do, not who the person has to be: whoever signs in with a NIHO account joins.
 * `providerDisplayName` is the provider's name when the office has one on record.
 */
export function hostTeamInvitationEmail(input: { readonly siteUrl: string; readonly token: string; readonly expiresAt: string; readonly providerDisplayName: string | null }): RenderedMail {
  const until = JST.format(new Date(input.expiresAt));
  const name = input.providerDisplayName && input.providerDisplayName.trim() !== "" ? input.providerDisplayName.trim() : null;
  return mail(name ? `「${name}」のメンバーへのご招待` : "NIHO Travel のホストからメンバーへのご招待", [
    { kind: "p", text: name ? `NIHO Travel のホスト「${name}」のメンバー（スタッフ、担当：すべての体験）として招待されました。` : "NIHO Travel のホストに、メンバー（スタッフ、担当：すべての体験）として招待されました。" },
    { kind: "p", text: "スタッフ（担当：すべての体験）は、開催枠の編集、予約の確認、予約者への返信ができます。" },
    {
      kind: "link",
      lead: `下のリンクを開いて、NIHO アカウントでログインすると参加できます。リンクは ${until} まで、1 回だけ使えます。最初にリンクを開いたブラウザで続けてください。`,
      label: "NIHO アカウントでログインして参加する",
      href: `${absolute(input.siteUrl, HOST_TEAM_INVITE_PATH)}#t=${encodeURIComponent(input.token)}`,
    },
    { kind: "p", text: NEW_ACCOUNT_GUIDE },
    { kind: "p", text: "メールのアプリの中でリンクが開いたときは、そのブラウザのままログインを続けてください。別のブラウザで開き直すと、使えなくなります。" },
    { kind: "p", text: "心当たりがなければ、このメールは無視してください。" },
    REPLY,
  ], "ja");
}

/**
 * 「通知の宛先の確認」: the link that makes this address the one this site emails (`/host/notification-email#t=<token>`; the
 * token in the fragment only). It works once and until `expiresAt`. Someone else may have typed the address: the email says
 * nothing changes unless the link is opened.
 */
export function hostAddressConfirmationEmail(input: {
  readonly siteUrl: string; readonly token: string; readonly expiresAt: string;
  /** `registration`: the first request, made by the host's registration (#890). It says thank you and what the confirmation opens. */
  readonly purpose?: "registration";
}): RenderedMail {
  const until = JST.format(new Date(input.expiresAt));
  const href = `${absolute(input.siteUrl, HOST_NOTIFICATION_EMAIL_PATH)}#t=${encodeURIComponent(input.token)}`;
  if (input.purpose === "registration") {
    return mail("ホスト登録ありがとうございます：連絡先の確認", [
      { kind: "p", text: "ホスト登録ありがとうございます。" },
      {
        kind: "link",
        lead: `下のボタンで連絡先を確認すると、体験のページを公開できます。リンクは ${until} まで、1 回だけ使えます。`,
        label: "連絡先を確認する",
        href,
      },
      { kind: "p", text: "心当たりがなければ、このメールは無視してください。何も変わりません。" },
      REPLY,
    ], "ja");
  }
  return mail("通知の宛先の確認", [
    { kind: "p", text: "NIHO Travel ホストの通知を、このアドレスで受け取るための確認です。" },
    {
      kind: "link",
      lead: `下のリンクを開いて「このアドレスに切り替える」を押すと、予約などの通知がこのアドレスに届くようになります。リンクは ${until} まで、1 回だけ使えます。`,
      label: "宛先を切り替える",
      href,
    },
    { kind: "p", text: "心当たりがなければ、このメールは無視してください。宛先は変わりません。" },
    REPLY,
  ], "ja");
}

/**
 * 「売上の送金に、受取口座が必要です」 (#725, docs/host-payouts.md): the host's share is due and there is no payout account that can receive it. It says
 * only that, and where to register (設定 › 受取口座); never an amount or a booking.
 */
export function hostAgentPayoutAccountEmail(input: { readonly siteUrl: string; readonly providerId: string }): RenderedMail {
  return mail("売上の送金に、受取口座の登録が必要です", [
    { kind: "p", text: "体験が終わり、売上をお送りする時期になりました。送り先の受取口座が登録されていないか、まだ受け取れる状態ではありません。" },
    {
      kind: "link",
      lead: "ホストの画面の「設定 › 受取口座」から登録を済ませてください。済み次第、お送りします。",
      label: "受取口座を開く",
      href: absolute(input.siteUrl, hostPayoutSettingsPath(input.providerId)),
    },
    REPLY,
  ], "ja");
}

/**
 * 「受取口座に追加の情報が必要です」 (#710, docs/host-payouts.md): Stripe asks for more about the host's payout account. It says only
 * that, and where to go (設定 › 受取口座, which opens Stripe's pages); never what Stripe asked for, and no link into Stripe.
 */
export function hostPayoutAccountEmail(input: { readonly siteUrl: string; readonly providerId: string }): RenderedMail {
  return mail("受取口座に追加の情報が必要です", [
    { kind: "p", text: "Stripe で、受取口座の追加の情報の入力が必要になりました。" },
    {
      kind: "link",
      lead: "ホストの画面の「設定 › 受取口座」から、Stripe の画面で入力してください。",
      label: "受取口座を開く",
      href: absolute(input.siteUrl, hostPayoutSettingsPath(input.providerId)),
    },
    REPLY,
  ], "ja");
}
