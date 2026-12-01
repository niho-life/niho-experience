import { PROVIDER_REQUIRED_CODE, PROVIDER_REQUIRED_MESSAGE } from "@/lib/host/api-path";
import { asPublicationPrice } from "./publication-terms";

/*
 * 体験の編集の、保存や公開が返すエラーの言葉。HostPublicationWorkspace から移しただけ (#841)。
 */
export const readError: Record<string, string> = {
  [PROVIDER_REQUIRED_CODE]: PROVIDER_REQUIRED_MESSAGE,
  SESSION_ENDED: "ログイン状態が切れました。入力は、このタブを閉じるまで残しています。再ログインして再読み込みしてください。",
  SESSION_REFRESH_REQUIRED: "ログイン状態を更新できませんでした。入力を保持しました。再読み込みしてください。",
  FORBIDDEN: "この体験を操作する権限がありません。入力は保持しています。",
  SELLER_SETUP_REQUIRED: "販売者または受取口座の設定を完了してから体験を保存してください。入力は保持しています。",
  SELLER_PROFILE_AMBIGUOUS: "販売者の選択が必要です。NIHO アカウントの情報を確認してください。入力は保持しています。",
  OPERATIONS_SUSPENDED: "運営がこの体験の販売を止めています。運営が解除するまで、公開も受付もできません。入力は保持しています。",
  PUBLICATION_BLOCKED: "公開条件を満たしていません。必要項目と開催枠を確認してください。",
  VERSION_CONFLICT: "別の更新が先に保存されました。最新状態を確認できます。入力は保持しています。",
  UNAVAILABLE: "保存結果を確認できませんでした。入力は保持しています。最新状態を読み直してから続けてください。",
  TRANSLATION_UNAVAILABLE: "英語案を作成できませんでした。入力はそのまま保持しています。",
  PAYOUT_CHECK_UNAVAILABLE: "Stripeで販売者の受取口座を確認できませんでした。時間をおいて再度お試しください。",
  READINESS_UNAVAILABLE: "Stripeの状態を確認できませんでした。時間をおいて再度お試しください。",
  SELLER_EXISTS: "販売者プロフィールがあるホストは、この選択はできません。",
  CONNECT_NOT_READY: "自分の Stripe アカウントの状態を確認できませんでした。設定の受取口座を確認してください。",
  DIRECT_SELLER_REQUIRED: "独立 10% に切り替えるには、自分の Standard Stripe アカウントを販売用として登録してください。",
  LEGACY_BOOKING_HOLD: "旧条件の決済を確認中です。確認が終わってからプランを変更してください。",
  BOOKINGS_MUST_BE_STOPPED: "販売プランを変える前に、予約受付を停止してください。",
  APPROVAL_REQUESTS_PENDING: "決済リンクをまだ送っていない申込があります。事務局が申込への対応を終えてから変更してください。",
  PLAN_NOT_AVAILABLE: "この販売プランは現在選べません。ページを読み込み直し、「独立 10%」か「NIHOサポート 15%」を選んでください。",
  SELLER_MISMATCH: "この体験の販売者が、登録した販売者と一致しません。",
  SELLER_DISCLOSURE_REQUIRED: "先に「販売者表示」で、特定商取引法に基づく表記を保存してください。",
  CONSENT_OUTDATED: "同意の内容が更新されました。ページを読み込み直して、もう一度ご確認ください。",
  CONSENT_REQUIRED: "同意にチェックを入れてください。",
};

export const BLOCKER_COPY: Record<string, string> = {
  ACCOUNT_NOT_USABLE: "ログインしているアカウントが利用できる状態か確認してください。",
  CANCELLATION_TERMS_REQUIRED: "取消期限と返金割合を入力してください。",
  AGENT_CONSENT_REQUIRED: "「サポート 15%（NIHO が代金を受け取る）」への同意を、もう一度確認してください。",
  NIHO_SUPPORT_CONSENT_REQUIRED: "「NIHOサポート 15%」への同意を、もう一度確認してください。",
  SELLER_DISCLOSURE_REQUIRED: "「販売者表示」の保存が必要です。保存した名前と体験の販売者名が一致しているか確認してください。",
  CONNECT_NOT_READY: "販売者の受取口座を確認してください。",
  CONSENT_OUTDATED: "掲載条件が更新されました。最新の条件を確認して公開してください。",
  FEE_SETTINGS_REQUIRED: "運営側の手数料設定が完了するまで公開できません。",
  SUPPORT_CONSENT_REQUIRED: "NIHOサポートの利用範囲と合計手数料を確認し、現在の条件に同意してください。",
  MANUSCRIPT_REQUIRED: "日本語原稿と確認済みの英語原稿を完成させてください（日本語のみで公開する場合は、日本語原稿を完成させてください）。",
  NOTIFICATION_ADDRESS_REQUIRED: "アカウントの「通知メールの宛先」で、メールアドレスを確認してください。確認のメールのリンクを開くと、公開できます。",
  OPERATIONS_SUSPENDED: "運営停止中のため再開できません。",
  PROVIDER_SUSPENDED: "運営がこのホストの公開と受付を止めています。運営が解除するまで、公開も再開もできません。",
  OWNER_NOT_CURRENT: "オーナーの権限を確認できません。ログインし直してください。",
  PAYMENT_REUSE_CONSENT_REQUIRED: "受取口座で売上を受け取ることへの同意を確認してください。",
  PHOTOS_REQUIRED: "写真を追加し、日本語と英語の説明を入力してください。",
  PRICE_REQUIRED: "料金を入力してください。無料は0円、有料は50円以上です。",
  PUBLIC_CONTENT_INVALID: "公開原稿の入力内容を確認してください。",
  READINESS_EXPIRED: "販売者と受取口座の確認が期限切れです。オーナーが受取口座の画面で最新の状態を確認してから、読み込み直してください。",
  READINESS_MISSING: "販売者の最新の状態を確認できません。オーナーが受取口座の画面で最新の状態を確認してから、読み込み直してください。",
  SCHEDULE_REQUIRED: "販売できる開催枠をカレンダーに追加してください。",
  SELLER_MISMATCH: "販売者表示と受取口座が、登録されている販売者と一致しません。",
  SELLER_REQUIRED: "売り方を選んでください。NIHO に任せるか、自分で売るかを選ぶと、予約を受け始められます。",
  SALES_PLAN_REQUIRED: "売り方を選んでください。NIHO に任せるか、自分で売るかを選ぶと、予約を受け始められます。",
  SLUG_IN_USE: "この公開URLはすでに使われています。別のURLを入力してください。",
};

export function apiErrorMessage(body: unknown, status: number): string {
  const error = typeof body === "object" && body !== null && "error" in body ? (body as { error?: unknown }).error : null;
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
  if (code === "PUBLICATION_BLOCKED" && typeof error === "object" && error !== null && "blockers" in error && Array.isArray((error as { blockers: unknown }).blockers)) {
    const blockers = ((error as { blockers: unknown[] }).blockers).filter((item): item is string => typeof item === "string");
    const details = blockers.map((item) => BLOCKER_COPY[item]).filter(Boolean);
    if (details.length) return details.join(" ");
  }
  return readError[code] ?? (status === 404 ? "体験が見つかりません。" : "処理できませんでした。入力を保持しています。時間をおいて再試行してください。");
}
export function writeOutcomeNeedsReconciliation(status: number): boolean {
  return status === 408 || status === 409 || status >= 500;
}

/** 作成の「体験名」の欄の名前：選んだ言語で、どの言語の名前かを言う（#867）。両方のときは、同じ名前が入ることを言う。 */
export function createNameLabel(listing: { readonly en: boolean; readonly ja: boolean }): { label: string; hint?: string } {
  if (listing.en && listing.ja) return { label: "体験名", hint: "英語と日本語に、同じ名前が入ります。あとで別々に書けます" };
  return { label: listing.ja ? "体験名（日本語）" : "体験名（英語）" };
}

/** 作成が押せないとき、足りないことを1行で。そろっていれば null。 */
export function createMissingText(name: string, price: string): string | null {
  const missing = [name.trim() ? null : "体験名", asPublicationPrice(price) === null ? "料金" : null].filter((part): part is string => part !== null);
  return missing.length ? `作成するには、${missing.join("と")}が必要です。` : null;
}
