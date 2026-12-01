/* eslint-disable @next/next/no-img-element -- private authenticated cover preview */
"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { hostActionClass } from "@/components/host/host-ui";
import { WRITE_STATE_WORDS, type WriteVisibility } from "@/lib/write/client-types";

export type PublishMissing = { readonly id: string; readonly label: string };

/** 足りない項目を直す操作の名前（押すとその欄へ行く）。 */
const FIX_LABEL: Readonly<Record<string, string>> = { category: "選ぶ", author: "入れる", title: "題へ", body: "本文へ", cover: "写真へ", slug: "URL へ", description: "紹介へ" };
export const publishFixLabel = (id: string) => FIX_LABEL[id] ?? "直す";

/**
 * 公開を押したときの確認（#925）。公開前チェックは常には出さず、ここで、足りないものだけを言う（「あと2つで公開できます」）。押すとその欄へ行く。
 * サーバーだけが知っている理由（#922）も、同じ所に出す。そろっていれば、一覧に出る見え方（写真・カテゴリー・題）と、見せる範囲を見せて公開する。
 * 閉じ方は、ほかの所を押す・Esc・選ぶ、のどれでも（保存や公開の最中は閉じない）。閉じたら、押したボタンへフォーカスを戻す。
 */
export function WritePublishDialog({ open, onClose, onClosed, busy, publishing, published, missing, onFix, error, language, visibility, onVisibility, preview, onPublish, urlText, onChangeUrl }: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** 閉じたあと（フォーカスを元のボタンへ戻す）。 */
  readonly onClosed: () => void;
  /** 保存や公開の最中（閉じられない）。 */
  readonly busy: boolean;
  /** 公開ボタンを押せない理由（本文の写真を上げている最中など）。 */
  readonly publishing: boolean;
  /** いま公開中の記事の「変更を公開」か。 */
  readonly published: boolean;
  readonly missing: readonly PublishMissing[];
  readonly onFix: (id: string) => void;
  /** 公開できなかった理由の文と、直す欄へ行くボタン。 */
  readonly error: ReactNode;
  readonly language: "en" | "ja";
  readonly visibility: WriteVisibility;
  readonly onVisibility: (value: WriteVisibility) => void;
  readonly preview: { readonly title: string; readonly category: string | null; readonly coverUrl: string | null; readonly coverAlt: string };
  readonly onPublish: () => void;
  /** 公開の URL（`/guides/…`、日本語の記事は `/ja/guides/…`）。最初の公開のときだけ渡す（公開したあとは変えられない）。 */
  readonly urlText?: string;
  /** 「変える」：記事の URL の欄へ行く。 */
  readonly onChangeUrl?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (open && !element?.open) element?.showModal();
    if (!open && element?.open) element.close();
  }, [open]);
  const count = missing.length;
  const where = language === "ja" ? "日本語サイトの「読みもの」と検索に出ます" : "英語サイトの「Guides」と検索に出ます";
  return (
    <dialog
      ref={dialog}
      className="write-modal write-publish-sheet"
      aria-labelledby="write-publish-title"
      onCancel={(event) => { if (busy) event.preventDefault(); else onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}
      onClose={() => { onClose(); onClosed(); }}
    >
      {count ? (
        <>
          <h2 id="write-publish-title">あと{count}つで公開できます</h2>
          <ul>{missing.map((item, index) => <li key={item.id}><span>{item.label}</span><button autoFocus={index === 0} type="button" onClick={() => onFix(item.id)}>{publishFixLabel(item.id)}</button></li>)}</ul>
        </>
      ) : (
        <>
          <h2 id="write-publish-title">{published ? "変更を公開しますか" : "この記事を公開しますか"}</h2>
          <article className="write-publish-card" aria-label="一覧に出る見え方">
            {preview.coverUrl ? <img src={preview.coverUrl} alt={preview.coverAlt} /> : <span className="write-publish-card-empty" aria-hidden="true" />}
            <div>
              {preview.category ? <small>{preview.category}</small> : null}
              <b lang={language}>{preview.title.trim() || "無題の記事"}</b>
            </div>
          </article>
          {urlText ? (
            <div className="write-publish-url">
              <div>
                <span>公開の URL</span>
                <b lang="en">{urlText}</b>
                <small>公開したあとは変えられません。</small>
              </div>
              {onChangeUrl ? <button type="button" onClick={onChangeUrl}>変える</button> : null}
            </div>
          ) : null}
          <fieldset>
            <legend>見せる範囲</legend>
            <label className="write-check"><input autoFocus type="radio" name="visibility" checked={visibility === "PUBLIC"} onChange={() => onVisibility("PUBLIC")} /><span>だれでも<small>{where}</small></span></label>
            <label className="write-check"><input type="radio" name="visibility" checked={visibility === "UNLISTED"} onChange={() => onVisibility("UNLISTED")} /><span>{WRITE_STATE_WORDS.unlisted}<small>一覧と検索には出ません</small></span></label>
          </fieldset>
        </>
      )}
      {error}
      <div className="write-modal-actions">
        <button type="button" disabled={busy} onClick={onClose}>{count ? "閉じる" : "やめる"}</button>
        {count ? null : <button type="button" className={`${hostActionClass("primary")} disabled:opacity-55`} disabled={busy || publishing} onClick={onPublish}>{busy ? "処理中…" : published ? "変更を公開" : "公開する"}</button>}
      </div>
    </dialog>
  );
}
