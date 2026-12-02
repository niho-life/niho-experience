"use client";

import Link from "next/link";
import type { MouseEvent, Ref } from "react";
import { hostActionClass } from "@/components/host/host-ui";
import { HostIcon } from "@/components/host/HostIcon";
import type { ArticleTone } from "./write-list-model";
import { WriteMoreMenu, type WriteMenuItems } from "./WriteMoreMenu";

/** 主ボタン：下書き＝公開する／公開中で変更なし＝公開ページを見る／変更あり＝変更を公開／停止中＝もう一度公開する（#925）。 */
export type WritePrimary =
  | { readonly kind: "publish"; readonly label: string; readonly tone: "primary" | "quiet"; readonly disabled: boolean; readonly onPress: () => void }
  | { readonly kind: "view"; readonly href: string };

/** 下の1行（スマホ）は幅が足りないので、見えている文字を短くする（名前は `aria-label` に全部入れる：「公開」「見る」は、名前の一部）。 */
export function WritePrimaryButton({ primary, buttonRef, className = "", compact = false }: { primary: WritePrimary; buttonRef?: Ref<HTMLButtonElement>; className?: string; compact?: boolean }) {
  if (primary.kind === "view") {
    return <a href={primary.href} target="_blank" rel="noreferrer" aria-label={compact ? "公開ページを見る" : undefined} className={`${hostActionClass("outline", { small: true })} ${className}`}>{compact ? "見る" : "公開ページを見る"}<HostIcon name="external" outline className="size-4" /></a>;
  }
  const look = primary.tone === "primary" ? hostActionClass("primary") : hostActionClass("outline", { small: true });
  return <button ref={buttonRef} type="button" aria-label={compact ? primary.label : undefined} className={`${look} disabled:opacity-55 ${className}`} disabled={primary.disabled} onClick={primary.onPress}>{compact ? "公開" : primary.label}</button>;
}

/**
 * 編集画面の上の1行（#925）：左「‹ 記事」／まん中「状態・保存」／右「プレビュー・主ボタン1つ・…」。
 * 題の繰り返し・公開 URL の帯・言語の注意は無い。スマホでは「‹・状態・設定・…」（主ボタンとプレビューは下の1行と「…」）。
 */
export function WriteTopBar({ listPath, onBack, statusLabel, tone, saveLabel, savePhase, onPreview, previewDisabled, primary, primaryRef, menu, onOpenSettings, settingsRef, inert }: {
  readonly listPath: string;
  readonly onBack: (event: MouseEvent) => void;
  readonly statusLabel: string;
  readonly tone: ArticleTone;
  readonly saveLabel: string;
  readonly savePhase: string;
  readonly onPreview: () => void;
  readonly previewDisabled: boolean;
  readonly primary: WritePrimary;
  readonly primaryRef: Ref<HTMLButtonElement>;
  readonly menu: WriteMenuItems;
  readonly onOpenSettings: () => void;
  readonly settingsRef: Ref<HTMLButtonElement>;
  /** 設定の1枚が開いているあいだ、上の行は押せない・読み上げない。 */
  readonly inert?: boolean;
}) {
  return (
    <header className="write-editor-header" inert={inert}>
      <Link href={listPath} onClick={onBack} className="write-editor-back"><HostIcon name="chevronLeft" outline className="size-[18px]" /><span>記事</span></Link>
      <div className="write-status-group">
        <span className="write-state-dot" data-tone={tone} aria-hidden="true" />
        <span className="write-publication-status">{statusLabel}</span>
        <span className={`write-save-status write-save-${savePhase}`} role="status" aria-live="polite">{saveLabel}</span>
      </div>
      <div className="write-header-actions">
        <button type="button" className={`${hostActionClass("outline", { small: true })} write-top-preview disabled:opacity-55`} disabled={previewDisabled} onClick={onPreview}>プレビュー</button>
        <WritePrimaryButton primary={primary} buttonRef={primaryRef} className="write-top-primary" />
        <button ref={settingsRef} type="button" className="write-top-settings" aria-label="記事の設定" onClick={onOpenSettings}><HostIcon name="settings" outline className="size-5" /></button>
        <WriteMoreMenu items={menu} />
      </div>
    </header>
  );
}
