"use client";

import Link from "next/link";
import { useRef } from "react";
import { hostActionClass } from "@/components/host/host-ui";
import { HostIcon } from "@/components/host/HostIcon";
import type { WriteProviderChoice, WriteWriterStatus } from "@/lib/write/client-types";

/** 書く名義の選び：`writer`（自分の記事）か、ホストの ID。`/write/new?as=` と同じ語。 */
export function writeNewChoices(providers: readonly WriteProviderChoice[], writerStatus: WriteWriterStatus): readonly { readonly as: string; readonly label: string }[] {
  return [
    ...providers.map((provider) => ({ as: provider.id, label: provider.displayName })),
    ...(writerStatus === "authorized" ? [{ as: "writer", label: "自分の記事（記事ライター）" }] : []),
  ];
}

export function writeNewPath(newPath: string, experience: string | null, as?: string): string {
  const query = new URLSearchParams([...(experience ? [["experience", experience]] : []), ...(as ? [["as", as]] : [])]).toString();
  return query ? `${newPath}?${query}` : newPath;
}

/**
 * 「新しい記事」（#927）：押すと、題も本文も空の書く画面が開く（言語・題を先に聞く画面は無い）。書く名義が1つなら、そのままリンク（名義は書く画面が決める）。
 * 名義が複数（ホストが複数、または自分の記事もある）ときだけ、どの名義で書くかを1回選ぶ。名義は作成後に変えられない。
 */
export function WriteNewButton({ providers, writerStatus = "disabled", experience, newPath = "/write/new", triggerClassName }: {
  readonly providers: readonly WriteProviderChoice[];
  readonly writerStatus?: WriteWriterStatus;
  readonly experience: string | null;
  readonly newPath?: string;
  /** 並びの調整など、ボタンの外側の指定だけ。見た目（主操作）は共通部品のまま。 */
  readonly triggerClassName?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const choices = writeNewChoices(providers, writerStatus);
  const className = hostActionClass("primary", triggerClassName ? { extra: triggerClassName } : {});
  const label = <><HostIcon name="plus" outline className="size-4" />新しい記事</>;
  if (choices.length <= 1) return <Link href={writeNewPath(newPath, experience)} className={className}>{label}</Link>;
  return (
    <>
      <button ref={trigger} type="button" className={className} onClick={() => dialog.current?.showModal()}>{label}</button>
      <dialog
        ref={dialog}
        className="write-new-dialog"
        aria-labelledby="write-new-dialog-title"
        onClose={() => trigger.current?.focus()}
        onClick={(event) => { if (event.target === dialog.current) dialog.current?.close(); }}
      >
        <div className="write-new-dialog-card">
          <header><div><h2 id="write-new-dialog-title">新しい記事</h2><p>どの名義で書きますか。作成後に名義は変更できません。</p></div><button type="button" className="write-dialog-close" onClick={() => dialog.current?.close()} aria-label="新しい記事を閉じる">×</button></header>
          <ul className="write-new-choices">
            {choices.map((choice) => <li key={choice.as}><Link href={writeNewPath(newPath, experience, choice.as)} className={hostActionClass("outline", { extra: "w-full justify-start" })}>{choice.label}</Link></li>)}
          </ul>
        </div>
      </dialog>
    </>
  );
}
