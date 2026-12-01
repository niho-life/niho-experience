/* eslint-disable @next/next/no-img-element -- private authenticated media */
"use client";

import { useRef } from "react";
import { HostConfirmDialog } from "@/components/host/HostConfirmDialog";
import { hostActionClass } from "@/components/host/host-ui";
import type { WriteGuide } from "@/lib/write/client-types";
import { photoImpactLines, type PhotoImpact } from "./write-photo-impact";

/** 取り消す・停止するなど、戻しにくい操作の確認ボタン（/host の DANGER_BUTTON と同じ見た目）。 */
const DANGER = "text-action-sm inline-flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-line-strong bg-canvas px-5 text-danger hover:bg-danger-pale";

/**
 * 写真の掲載権利の取り消しの確認（#870）。ブラウザの確認ではなく、どの写真か・どこで使われているかを出し、
 * 既定のフォーカスは「やめる」。ボタンは結果の言葉。
 */
export function WriteRevokePhotoDialog({ articleId, assetId, label, impact, onConfirm, onClose }: {
  readonly articleId: string;
  readonly assetId: string;
  readonly label: string;
  readonly impact: PhotoImpact;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const stay = useRef<HTMLButtonElement>(null);
  return (
    <HostConfirmDialog
      title="この写真の掲載権利を取り消しますか？"
      description="取り消すと、この記事のすべての場所から、この写真が直ちに外れます。"
      focusRef={stay}
      stayRef={stay}
      confirm={<button type="submit" className={DANGER}>権利を取り消して外す</button>}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <div className="mt-4 flex gap-4">
        <img src={`/write/api/guides/${encodeURIComponent(articleId)}/media/${encodeURIComponent(assetId)}`} alt="" className="size-20 shrink-0 rounded-xl bg-sand object-cover" />
        <div className="min-w-0">
          <p className="text-nav [overflow-wrap:anywhere]">{label}</p>
          <ul className="text-body mt-2 grid gap-1 text-muted">{photoImpactLines(impact).map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      </div>
    </HostConfirmDialog>
  );
}

/** 公開の停止の確認。旅行者のページから消えるが、下書きは残ることを言う。 */
export function WriteStopDialog({ onConfirm, onClose }: { readonly onConfirm: () => void; readonly onClose: () => void }) {
  const stay = useRef<HTMLButtonElement>(null);
  return (
    <HostConfirmDialog
      title="公開を停止しますか？"
      description="旅行者向けのページから、この記事が表示されなくなります。下書きは残り、あとから再公開できます。"
      focusRef={stay}
      stayRef={stay}
      confirm={<button type="submit" className={DANGER}>公開を停止する</button>}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}

const whenLabel = (utc: string) => {
  const date = new Date(utc);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
};

/**
 * 別の画面で記事が先に更新されたあと、どちらを使うかの確認（#870）。
 * 「自分の入力を残す」は、別の画面の内容をこのタブの入力で置き換える。「最新にする」は、このタブの入力を捨てる。どちらも先に言う。
 */
export function WriteConflictDialog({ choice, latest, adopted = [], onConfirm, onClose }: {
  readonly choice: "keep-mine" | "use-latest";
  readonly latest: Pick<WriteGuide, "title" | "updatedAtUtc">;
  /** 「自分の入力を残す」でも最新に合わせる項目の名前（公開後に変えられないもの。例：「記事のURL」）。 */
  readonly adopted?: readonly string[];
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const stay = useRef<HTMLButtonElement>(null);
  const when = whenLabel(latest.updatedAtUtc);
  const saved = `別の画面で${when ? `${when}に` : ""}保存された「${latest.title.trim() || "無題の記事"}」`;
  return choice === "keep-mine" ? (
    <HostConfirmDialog
      title="このタブの入力で置き換えますか？"
      description={`${saved}は、このタブの入力に置き換わります。${adopted.length ? `${adopted.join("・")}は、公開済みのものを使います。` : ""}`}
      focusRef={stay}
      stayRef={stay}
      confirm={<button type="submit" className={DANGER}>この入力で置き換える</button>}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  ) : (
    <HostConfirmDialog
      title="最新の記事に切り替えますか？"
      description={`${saved}を開きます。このタブの入力は消えます。残したいときは、先に「題名と本文をコピー」を押してください。`}
      focusRef={stay}
      stayRef={stay}
      confirm={<button type="submit" className={hostActionClass("primary")}>最新に切り替える</button>}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
