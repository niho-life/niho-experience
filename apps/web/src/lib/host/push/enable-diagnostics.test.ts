import { describe, expect, it } from "vitest";
import { hostPushEnableFailureDetails, hostPushEnableFailureNotice, type HostPushEnableFailureStage } from "./enable-diagnostics";

describe("host push enable diagnostics", () => {
  it.each([
    ["permission", "通知の許可を確認できませんでした。ブラウザーの通知設定を確認してください。"],
    ["service-worker", "通知機能を準備できませんでした。ページを再読み込みしてもう一度お試しください。"],
    ["application-key", "通知機能の設定を読み込めませんでした。ページを再読み込みしてもう一度お試しください。"],
    ["subscription-read", "この端末の通知状態を読み取れませんでした。ページを再読み込みしてもう一度お試しください。"],
    ["subscription-reset", "古い通知登録を更新できませんでした。ブラウザーの通知設定を確認して再試行してください。"],
    ["subscription-create", "ブラウザーのプッシュサービスに接続できませんでした。サイト通知の許可、ブラウザー固有のプッシュ設定（BraveではGoogleサービス）、ネットワークを確認して再試行してください。"],
    ["subscription-save", "通知登録を保存できませんでした。ページを再読み込みして再試行してください。改善しない場合は、ブラウザーの種類とバージョンを添えてサポートへ連絡してください。"],
  ] satisfies Array<[HostPushEnableFailureStage, string]>)("shows the %s failure stage", (stage, notice) => {
    expect(hostPushEnableFailureNotice(stage)).toBe(notice);
  });

  it("keeps diagnostics to a stage, standard error name, valid status and known API code", () => {
    const error = new DOMException("private push endpoint must not be logged", "NotAllowedError");
    const details = hostPushEnableFailureDetails("subscription-create", error, 0);
    expect(details).toEqual({ stage: "subscription-create", errorName: "NotAllowedError" });
    expect(JSON.stringify(details)).not.toContain("private push endpoint");
    expect(hostPushEnableFailureDetails("subscription-save", new Error("network failure"), 503)).toEqual({
      stage: "subscription-save",
      errorName: "Error",
      httpStatus: 503,
    });
    expect(hostPushEnableFailureDetails("subscription-save", new Error("not saved"), 400, "endpoint_not_allowed")).toEqual({
      stage: "subscription-save", errorName: "Error", httpStatus: 400, httpErrorCode: "endpoint_not_allowed",
    });
    expect(hostPushEnableFailureDetails("subscription-save", new Error("not saved"), 400, "https://private-endpoint.example/token")).toEqual({
      stage: "subscription-save", errorName: "Error", httpStatus: 400,
    });
  });
});
