export type HostPushEnableFailureStage =
  | "permission"
  | "service-worker"
  | "application-key"
  | "subscription-read"
  | "subscription-reset"
  | "subscription-create"
  | "subscription-save";

const SAFE_HTTP_ERROR_CODES = new Set([
  "cross_site_request", "invalid_body", "payload_too_large", "unsupported_media_type", "endpoint_not_allowed",
  "invalid_subscription", "signed_out", "identity_unavailable", "unauthenticated", "push_not_configured", "unavailable",
]);

const FAILURE_NOTICES: Record<HostPushEnableFailureStage, string> = {
  permission: "通知の許可を確認できませんでした。ブラウザーの通知設定を確認してください。",
  "service-worker": "通知機能を準備できませんでした。ページを再読み込みしてもう一度お試しください。",
  "application-key": "通知機能の設定を読み込めませんでした。ページを再読み込みしてもう一度お試しください。",
  "subscription-read": "この端末の通知状態を読み取れませんでした。ページを再読み込みしてもう一度お試しください。",
  "subscription-reset": "古い通知登録を更新できませんでした。ブラウザーの通知設定を確認して再試行してください。",
  "subscription-create": "ブラウザーのプッシュサービスに接続できませんでした。サイト通知の許可、ブラウザー固有のプッシュ設定（BraveではGoogleサービス）、ネットワークを確認して再試行してください。",
  "subscription-save": "通知登録を保存できませんでした。ページを再読み込みして再試行してください。改善しない場合は、ブラウザーの種類とバージョンを添えてサポートへ連絡してください。",
};

export function hostPushEnableFailureNotice(stage: HostPushEnableFailureStage): string {
  return FAILURE_NOTICES[stage];
}

/** Console diagnostics contain only a stage, standard error name, HTTP status and a fixed API error code. */
export function hostPushEnableFailureDetails(stage: HostPushEnableFailureStage, error: unknown, httpStatus?: number, httpErrorCode?: unknown) {
  const rawName = error instanceof Error ? error.name : "";
  const errorName = /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(rawName) ? rawName : "UnknownError";
  const status = httpStatus !== undefined && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : undefined;
  const safeErrorCode = typeof httpErrorCode === "string" && SAFE_HTTP_ERROR_CODES.has(httpErrorCode) ? httpErrorCode : undefined;
  return {
    stage,
    errorName,
    ...(status !== undefined ? { httpStatus: status } : {}),
    ...(safeErrorCode !== undefined ? { httpErrorCode: safeErrorCode } : {}),
  };
}
