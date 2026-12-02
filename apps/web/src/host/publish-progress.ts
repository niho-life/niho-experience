import { blockerNames, publicationStatusLabel, splitBlockers, type PublicationStatus } from "@/components/host/publication-stages";
import { HOST_ACCOUNT_PATH, HOST_EXPERIENCES_PATH, HOST_SELLER_PATH, HOST_SETTINGS_PATH, hostCalendarExperiencePath, hostExperienceSalesEditPath, hostPayoutSettingsPath } from "@/lib/host/routes";

/*
 * ホームの「公開までの道のり」(#706, epic #700): two stages, ① 体験のページを公開する (no payout account needed) and
 * ② 予約の受付を始める. Every row reads what the host screens already have: the product's own `pageBlockers`,
 * `bookingBlockers` and `bookingOpen` (the list API the 体験 screen reads). A row is done when none of its reasons is
 * left; each row links to the screen that does it. Nothing here asks the server anything new.
 *
 * していないことを「済み」と言わない (#891): 行が「済み」になるのは、サーバーの判定がそれを確かめたときだけ。体験がまだ無いとき、売り方を選ぶ
 * 前の受取口座・販売者の行は、「まだ」（確かめていない）。2段目は、体験が無いうちは「あとで行うこと」の見出しだけにする。
 * 段の名前は「公開まで」「予約を受けるまで」。今いる段だけを開く（`open`）。
 *
 * 「通知メールの宛先の確認」 (#708; アカウントの「通知メールの宛先」で行う。設定 › 通知は見るだけ。#867) is a row only while the server still lists NOTIFICATION_ADDRESS_REQUIRED for the page: a host whose
 * address works sees no row (the list says nothing about it before the first experience exists, so there is none then either).
 */

export interface ProgressProduct {
  readonly id: string;
  readonly title: string;
  readonly status: PublicationStatus;
  readonly publicationBlockers: readonly string[];
  readonly pageBlockers?: readonly string[];
  readonly bookingBlockers?: readonly string[];
  readonly bookingOpen?: boolean;
  /** 売り方（販売プラン）。null: まだ選んでいない。省くと、一覧が言わなかった（確かめられない）。 */
  readonly salesPlan?: null | { readonly plan?: string };
}

export interface ChecklistRow {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly done: boolean;
  /** The screen that does it. */
  readonly href: string;
  readonly action: string;
  /** The row to do next (the one primary button of its stage). */
  readonly next: boolean;
}

export interface ChecklistStage {
  readonly title: string;
  readonly lead: string;
  readonly done: boolean;
  /** 今いる段。開いているのは1つだけ（もう一方は見出しと一言だけ）。 */
  readonly open: boolean;
  /** Not yet started in order, but allowed: the second stage may run beside the first. */
  readonly rows: readonly ChecklistRow[];
}

export interface PublishChecklist {
  /** The experience the rows are about (null before the first one is made). */
  readonly experienceId: string | null;
  readonly experienceTitle: string | null;
  readonly stage1: ChecklistStage;
  readonly stage2: ChecklistStage;
}

const PAGE_CONTENT = ["MANUSCRIPT_REQUIRED", "PUBLIC_CONTENT_INVALID", "PHOTOS_REQUIRED", "PRICE_REQUIRED", "CANCELLATION_TERMS_REQUIRED", "SLUG_IN_USE"] as const;
const SUPPORT = ["SUPPORT_CONSENT_REQUIRED", "FEE_SETTINGS_REQUIRED"] as const;
const PAYOUT = ["CONNECT_NOT_READY", "PAYMENT_REUSE_CONSENT_REQUIRED", "READINESS_MISSING", "READINESS_EXPIRED"] as const;
/** 売り方（販売プラン）を選んでいないとき、サーバーが言う理由（受取口座がまだ無い人は SELLER_REQUIRED）。 */
const PLAN_CHOICE = ["SALES_PLAN_REQUIRED", "SELLER_REQUIRED"] as const;
const SELLER_DISCLOSURE = ["SELLER_MISMATCH", "SELLER_DISCLOSURE_REQUIRED"] as const;
const PLAN_NAME: Readonly<Record<string, string>> = { NIHO_SUPPORT_15: "NIHOサポート 15%", INDEPENDENT_10: "独立販売 10%" };

const hasAny = (list: readonly string[], codes: readonly string[]) => list.some((code) => codes.includes(code) || (code.startsWith("READINESS_") && codes.includes("READINESS_MISSING")));

/** The experience to show: the first one whose bookings are not open yet; null when every experience is taking bookings. */
export function nextExperience(products: readonly ProgressProduct[]): ProgressProduct | null {
  if (products.length === 0) return null;
  return products.find((product) => !(product.bookingOpen ?? product.status === "PUBLISHED")) ?? null;
}

/** All of the provider's experiences take bookings already: there is nothing left for the card to say. */
export function checklistFinished(products: readonly ProgressProduct[]): boolean {
  return products.length > 0 && nextExperience(products) === null;
}

/**
 * The checklist's links name no host (the console keeps the one chosen, #964), but カレンダー's: it is named, as the editor's link to it is
 * (`providerId`, the host the checklist is for), so the calendar opens that host's experience and never guesses.
 */
export function publishChecklist(products: readonly ProgressProduct[], hostName: string, providerId: string | null = null): PublishChecklist | null {
  if (checklistFinished(products)) return null;
  const product = nextExperience(products);
  const editor = product ? `${HOST_EXPERIENCES_PATH}/${encodeURIComponent(product.id)}` : `${HOST_EXPERIENCES_PATH}/new`;
  const { page, booking } = product ? splitBlockers(product) : { page: ["MANUSCRIPT_REQUIRED"], booking: [] };
  const all = [...page, ...booking];
  const pagePublic = product?.status === "PUBLISHED";
  const left = (codes: readonly string[]) => product !== null && hasAny(all, codes);
  const pageContentLeft = product === null || hasAny(page, PAGE_CONTENT);
  const pageReady = product !== null && page.length === 0;

  const addressLeft = product !== null && page.includes("NOTIFICATION_ADDRESS_REQUIRED");
  const stage1Rows: ChecklistRow[] = [
    { key: "host", title: "ホストの情報", detail: hostName ? `${hostName} として登録しました` : "登録しました", done: true, href: HOST_SETTINGS_PATH, action: "見る", next: false },
    ...(addressLeft ? [{
      key: "notification", title: "通知メールの宛先の確認", detail: "確認のメールのリンクを開くと、ページを公開できます",
      done: false, href: `${HOST_ACCOUNT_PATH}#account-notification`, action: "確認する", next: false,
    }] : []),
    {
      key: "page", title: "体験のページを作る",
      detail: product === null ? "題・写真・料金・取消条件を入れて、体験のページを作ります"
        : pageContentLeft ? `残り：${blockerNames(page.filter((code) => (PAGE_CONTENT as readonly string[]).includes(code))).join("・")}` : "題と説明・写真・料金・取消条件がそろいました",
      done: !pageContentLeft, href: editor, action: product === null ? "作る" : pageContentLeft ? "続ける" : "見る", next: pageContentLeft,
    },
    {
      key: "publish-page", title: "ページを公開する",
      detail: pagePublic ? "公開中" : pageReady ? "公開できます" : "上の項目がそろうと公開できます",
      done: pagePublic, href: editor, action: pagePublic ? "見る" : "公開へ", next: !pagePublic && pageReady,
    },
  ];

  const supportLeft = left(SUPPORT);
  const payoutLeft = left(PAYOUT);
  const scheduleLeft = left(["SCHEDULE_REQUIRED"]);
  const bookingOpen = product !== null && (product.bookingOpen ?? pagePublic);
  const planChoiceLeft = left(PLAN_CHOICE);
  // 売り方を選んでいないとき、サーバーは「受取口座の登録」などの理由を返す。画面では、1つの理由「売り方を選ぶ」に統一する（#891）。
  const waiting = [...(planChoiceLeft ? ["売り方を選ぶ"] : []), ...blockerNames(all.filter((code) => !(PLAN_CHOICE as readonly string[]).includes(code)))];
  const bookingReady = product !== null && all.length === 0;

  // 売り方：選んだ（販売プランがある）、または、前の契約で売れるとサーバーが確かめた（売り方・サポート・手数料の理由が1つも無い）ときだけ「済み」。
  const plan = product?.salesPlan ?? null;
  const planChosen = plan !== null;
  const legacyVerified = product !== null && product.salesPlan === null && !planChoiceLeft && !supportLeft;
  const planDone = planChosen || legacyVerified;
  const planName = plan?.plan ? PLAN_NAME[plan.plan] ?? null : null;
  const sellerNeeded = plan?.plan === "INDEPENDENT_10" || left(SELLER_DISCLOSURE);
  const sellerLeft = left(SELLER_DISCLOSURE);
  const verifiedAfterPlan = "売り方を選ぶと、はっきりします";
  // 受取口座をサーバーが見るのは、独立販売（自分の Stripe）と、前の契約の直接販売だけ。NIHOサポート・代理受領の受付では、受取口座を見ない。
  // 理由が1つも無い＝確かめた、ではないので、見ていない売り方では「済み」と言わない。
  const payoutChecked = plan?.plan === "INDEPENDENT_10" || legacyVerified;

  const stage2Rows: ChecklistRow[] = product === null ? [] : [
    ...(supportLeft && !planChosen ? [{
      key: "support", title: "売上の受け取り方", done: false,
      detail: hasAny(all, ["FEE_SETTINGS_REQUIRED"]) ? "手数料の設定は運営側で行います" : "サポートの条件と手数料を確かめて、同意します",
      href: `${HOST_SETTINGS_PATH}#settings-support`, action: "選ぶ", next: false,
    }] : [{
      key: "sales-plan", title: "売り方を選ぶ", done: planDone,
      detail: planName ? `選んだ売り方：${planName}` : planDone ? "選びました" : "NIHO に任せるか、自分で売るかを選びます",
      href: hostExperienceSalesEditPath(null, product.id), action: planDone ? "見る" : "選ぶ", next: false,
    }]),
    {
      key: "payout", title: "受取口座", done: payoutChecked && !payoutLeft,
      detail: !planDone ? verifiedAfterPlan
        : !payoutChecked ? "まだ確かめていません。報酬を受け取るのに必要です"
          : !payoutLeft ? "準備ができました" : "本人確認と口座の登録は Stripe の画面で行います（10分ほど）",
      href: hostPayoutSettingsPath(null), action: payoutChecked && payoutLeft ? "つなぐ" : "見る", next: false,
    },
    ...(sellerNeeded ? [{
      key: "seller", title: "販売者表示", done: !sellerLeft,
      detail: !sellerLeft ? "登録しました" : "予約の画面とページの末尾に出る、販売者の情報です",
      href: HOST_SELLER_PATH, action: sellerLeft ? "入れる" : "見る", next: false,
    }] : []),
    {
      key: "schedule", title: "開催枠", done: !scheduleLeft,
      detail: !scheduleLeft ? "入っています" : "予約を受ける日にちと時間を入れます",
      href: hostCalendarExperiencePath(providerId, product.id),
      action: scheduleLeft ? "入れる" : "見る", next: false,
    },
    {
      key: "open-booking", title: "予約の受付を始める",
      detail: bookingOpen ? "受付中" : bookingReady ? "始められます。ページも同時に公開されます" : `残り：${waiting.join("・")}`,
      done: bookingOpen, href: editor, action: bookingOpen ? "見る" : "始める", next: bookingReady,
    },
  ];

  return {
    experienceId: product?.id ?? null,
    experienceTitle: product && products.length > 1 ? product.title : null,
    // 今いる段だけを開く：公開まで → 公開したら、予約を受けるまで。体験がまだ無いうちは、2段目は見出しだけ。
    stage1: { title: "公開まで", lead: "受取口座はまだ要りません。公開すると、ページを見た人がホストに相談できます。", done: pagePublic, open: !pagePublic, rows: stage1Rows },
    stage2: {
      title: "予約を受けるまで", done: bookingOpen, open: pagePublic,
      lead: product === null ? "あとで行うこと" : pagePublic ? "売り方を選び、受取口座などを整えます。" : "公開のあとで行います。",
      rows: stage2Rows,
    },
  };
}

/** The status line of the experience the card is about, as the editor says it. */
export function checklistStatus(product: ProgressProduct | null): string {
  return product === null ? "まだ体験がありません" : publicationStatusLabel(product.status, product.bookingOpen ?? product.status === "PUBLISHED");
}
