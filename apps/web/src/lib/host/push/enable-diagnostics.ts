export type HostPushEnableFailureStage =
  | "permission"
  | "service-worker"
  | "application-key"
  | "subscription-read"
  | "subscription-reset"
  | "subscription-create"
  | "subscription-save";

const FAILURE_NOTICES: Record<HostPushEnableFailureStage, string> = {
  permission: "通知の許可を確認できませんでした。ブラウザーの通知設定を確認してください。",
  "service-worker": "通知機能を準備できませんでした。ページを再読み込みしてもう一度お試しください。",
  "application-key": "通知機能の設定を読み込めませんでした。ページを再読み込みしてもう一度お試しください。",
  "subscription-read": "この端末の通知状態を読み取れませんでした。ページを再読み込みしてもう一度お試しください。",
  "subscription-reset": "古い通知登録を更新できませんでした。ブラウザーの通知設定を確認して再試行してください。",
  "subscription-create": "ブラウザーのプッシュ通知登録に失敗しました。サイトの通知許可を確認して再試行してください。",
  "subscription-save": "通知登録を保存できませんでした。通信を確認して再試行してください。",
};

export function hostPushEnableFailureNotice(stage: HostPushEnableFailureStage): string {
  return FAILURE_NOTICES[stage];
}

/** Console diagnostics contain only a stage, a standard error name, and an HTTP status. Never include a push endpoint or key. */
export function hostPushEnableFailureDetails(stage: HostPushEnableFailureStage, error: unknown, httpStatus?: number) {
  const rawName = error instanceof Error ? error.name : "";
  const errorName = /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(rawName) ? rawName : "UnknownError";
  const status = httpStatus !== undefined && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : undefined;
  return status === undefined ? { stage, errorName } : { stage, errorName, httpStatus: status };
}
