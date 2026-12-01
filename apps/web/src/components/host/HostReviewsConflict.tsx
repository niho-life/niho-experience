"use client";

import { useState } from "react";
import type { HostNotice } from "@/host/payout";
import { GUEST_REVIEW_REPLY_CHANGED_TEXT } from "@/host/guest-reviews-text";
import { hostActionClass } from "./host-ui";

/** 返信がほかの画面で先に変わっていた失敗か。 */
export function isReplyConflict(notice: HostNotice | null): boolean {
  return notice?.tone === "error" && notice.message === GUEST_REVIEW_REPLY_CHANGED_TEXT;
}

/** コピーする文：日本語と、公開される英語。どちらも書いた本人のもの。 */
export function replyCopyText(reply: { japanese: string; english: string }): string {
  return [reply.japanese.trim(), reply.english.trim()].filter(Boolean).join("\n\n");
}

/**
 * 返信が競合したときの案内（#869）。書いた内容は消さずに画面へ残してあり、読み直す前にコピーして控えておける。
 * 読み直す手段はブラウザの再読み込みか、下のリンク。移動のときは離脱の確認（書きかけの返信があります）が止める。
 */
export function ReviewConflictPanel({ reply, reloadHref }: { reply: { japanese: string; english: string }; reloadHref: string }) {
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const copyReply = async () => {
    try {
      await navigator.clipboard.writeText(replyCopyText(reply));
      setCopy("done");
    } catch {
      setCopy("failed");
    }
  };
  return (
    <div data-review-conflict className="text-body mt-4 rounded-2xl bg-warn-pale p-4 text-ink">
      <p>先にほかの画面の返信を確かめたいときは、書いた日本語と英語をコピーしてから、ページを読み直してください。読み直すと、この画面に書いた内容は消えます。</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-5">
        <button type="button" onClick={() => void copyReply()} className={hostActionClass("link")}>書いた内容をコピー</button>
        <a href={reloadHref} className={hostActionClass("link")}>ページを読み直す</a>
      </div>
      {copy === "done" ? <p role="status" className="text-meta text-muted">コピーしました。</p> : null}
      {copy === "failed" ? <p role="alert" className="text-meta text-danger">コピーできませんでした。文字を選んでコピーしてください。</p> : null}
    </div>
  );
}
