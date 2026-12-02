"use client";

import Link from "next/link";
import { useRef, useState, type MouseEvent } from "react";
import { HostIcon } from "@/components/host/HostIcon";
import type { WriteGuide } from "@/lib/write/client-types";
import { counterpartButtonLabel, pairSwitchItems, sourceChangedLine, type CounterpartMode } from "@/lib/write/counterpart-words";
import type { WriteLanguage } from "@/lib/write/language";
import { WriteCounterpartDialog } from "./WriteCounterpartDialog";
import { WriteLanguageSwitch } from "./WriteLanguageSwitch";

/** 「日本語｜English」の枠と項目（`HostSegmented` と同じ見た目。リンクの項目に、状態を小さく添えるため、ここに持つ）。 */
const FRAME = "inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-sand p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const ITEM = "text-label inline-flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 transition-colors md:px-6";

/**
 * 記事を書く言語の切替の周り（#927 の `WriteLanguageSwitch` ＋ #928、モック 1・7）。
 * - 対が無いとき：今の切替（公開前は言語を選べる）と、その横に「English ＋」／「日本語 ＋」。押すと、もう一方を作る小さな画面。
 *   まだ保存していない記事や、保存できない状態では、出さない（`canCreate`）。
 * - 対があるとき：「日本語｜English」の2つの記事を行き来する。それぞれの書く画面へ、それぞれの状態を小さく添えて。
 *   訳した記事で、元がその後に直されていれば、1行（押すと元の記事を新しいタブで開く）。訳し直しは作らない。
 */
export function WriteLanguageBar({ guide, language, locked, disabled = false, onChange, canCreate, translationAvailable, beforeCreate, onNavigate }: {
  readonly guide: WriteGuide;
  readonly language: WriteLanguage;
  readonly locked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (language: WriteLanguage) => void;
  readonly canCreate: boolean;
  /** 英訳が使える設定のときだけ、「訳す」を出す。 */
  readonly translationAvailable: boolean;
  readonly beforeCreate: () => Promise<boolean>;
  /** 別の記事へ移るとき、未保存の入力があれば確認する（編集画面と同じ）。 */
  readonly onNavigate: (event: MouseEvent) => void;
}) {
  const items = pairSwitchItems(guide);
  const changed = sourceChangedLine(guide);
  if (items) {
    return <div className="write-language-bar">
      <nav aria-label="記事の言語（日本語と英語の記事を行き来する）" data-host-segmented className={FRAME}>
        {items.map((item) => {
          const inner = <><span lang={item.language}>{item.name}</span><small className="text-meta text-muted">{item.status}</small></>;
          const on = item.current ? "bg-canvas text-ink shadow-[0_1px_4px_rgb(28_28_26/0.12)]" : "text-muted hover:text-ink";
          if (item.href === undefined || disabled) {
            return <span key={item.language} aria-current={item.current ? "page" : undefined} aria-disabled={item.current ? undefined : "true"} className={`${ITEM} ${on}${!item.current ? " opacity-55" : ""}`}>{inner}</span>;
          }
          return <Link key={item.language} href={item.href} hrefLang={item.language} onClick={onNavigate} className={`${ITEM} ${on}`}>{inner}</Link>;
        })}
      </nav>
      {changed ? (
        <a className="write-source-changed" href={changed.href} target="_blank" rel="noreferrer">
          <span>{changed.text}</span>
          <HostIcon name="external" outline className="size-4" />
          <span className="sr-only">。元の記事を新しいタブで開く</span>
        </a>
      ) : null}
    </div>;
  }
  return <div className="write-language-bar">
    <WriteLanguageSwitch language={language} locked={locked} disabled={disabled} onChange={onChange} />
    {canCreate ? <WriteCounterpart guide={guide} language={language} disabled={disabled} translationAvailable={translationAvailable} beforeCreate={beforeCreate} /> : null}
  </div>;
}

function WriteCounterpart({ guide, language, disabled, translationAvailable, beforeCreate }: {
  readonly guide: WriteGuide;
  readonly language: WriteLanguage;
  readonly disabled: boolean;
  readonly translationAvailable: boolean;
  readonly beforeCreate: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const attempt = useRef<{ readonly mode: CounterpartMode; readonly id: string } | null>(null);
  return <>
    <button ref={trigger} type="button" className="write-language-add" aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>{counterpartButtonLabel(language)}</button>
    {open ? <WriteCounterpartDialog
      language={language} translationAvailable={translationAvailable} sourceId={guide.id} beforeCreate={beforeCreate} attempt={attempt}
      onClose={() => { setOpen(false); trigger.current?.focus(); }}
    /> : null}
  </>;
}
