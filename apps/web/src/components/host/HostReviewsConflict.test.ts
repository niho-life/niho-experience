import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GUEST_REVIEW_REPLY_CHANGED_TEXT } from "@/host/guest-reviews-text";
import { isReplyConflict, replyCopyText, ReviewConflictPanel } from "./HostReviewsConflict";

describe("レビュー返信の競合（#869）", () => {
  it("競合の文は、書いた内容が画面に残っていると言い、「読み込み直してください」とだけは言わない", () => {
    expect(GUEST_REVIEW_REPLY_CHANGED_TEXT).toContain("書いた内容はこの画面に残してあります");
    expect(GUEST_REVIEW_REPLY_CHANGED_TEXT).not.toContain("読み込み直してください");
  });

  it("競合の失敗だけを競合として扱う（ほかの失敗・成功は違う）", () => {
    expect(isReplyConflict({ tone: "error", message: GUEST_REVIEW_REPLY_CHANGED_TEXT })).toBe(true);
    expect(isReplyConflict({ tone: "error", message: "返信を公開できませんでした。時間をおいて、もう一度お試しください。" })).toBe(false);
    expect(isReplyConflict({ tone: "success", message: GUEST_REVIEW_REPLY_CHANGED_TEXT })).toBe(false);
    expect(isReplyConflict(null)).toBe(false);
  });

  it("案内は、読み直すと書いた内容が消えることを先に言い、コピーと読み直しの2つを出す", () => {
    const html = renderToStaticMarkup(createElement(ReviewConflictPanel, { reply: { japanese: "ありがとうございました。", english: "Thank you." }, reloadHref: "/host/reviews?providerId=sample-provider" }));
    expect(html).toContain("読み直すと、この画面に書いた内容は消えます");
    expect(html).toContain("書いた内容をコピー");
    expect(html).toMatch(/<a [^>]*href="\/host\/reviews\?providerId=sample-provider"[^>]*>ページを読み直す<\/a>/);
    // 書いた本人の文は、案内の画面に出さない（コピーは押したときだけ、クリップボードへ）。
    expect(html).not.toContain("ありがとうございました");
  });

  it("コピーする文は、日本語と英語を空行で分け、前後の空白を落とす", () => {
    expect(replyCopyText({ japanese: " ありがとうございました。\n", english: "Thank you. " })).toBe("ありがとうございました。\n\nThank you.");
    expect(replyCopyText({ japanese: "", english: "Thank you." })).toBe("Thank you.");
  });
});
