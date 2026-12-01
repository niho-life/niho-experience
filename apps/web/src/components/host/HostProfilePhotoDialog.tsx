"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { HostProfileDialog, PROFILE_BUTTON } from "./HostProfileDialog";
import { DialogMessage, useDialogRun } from "./HostProfileForms";
import { HostSharedPhotoOffer } from "./HostSharedPhoto";
import type { SaveResult } from "./host-profile-api";

const PICK = "inline-flex h-[52px] w-full items-center justify-center rounded-xl bg-sand text-label hover:bg-line disabled:opacity-50";

/**
 * One image of the host (the logo or the face) or of the member. Choosing a file saves it at once: choosing is the
 * confirmation that it may be shown (#835), so there is no rights checkbox, no description and no credit field.
 */
export function HostProfilePhotoDialog({ noun, imageUrl, imageAlt, round, note, confirmRemove, upload, remove, onClose }: {
  noun: "ロゴ" | "写真";
  imageUrl: string | null;
  imageAlt: string;
  round: boolean;
  note: string;
  /** When set, removing asks first with this sentence. */
  confirmRemove?: string;
  upload: (file: File) => Promise<SaveResult> | SaveResult;
  remove: () => Promise<SaveResult> | SaveResult;
  onClose: () => void;
}) {
  const run = useDialogRun(onClose);
  const input = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  /** Kept until it is saved: a photo shared from another app cannot be picked again here. */
  const [file, setFile] = useState<File | null>(null);
  const choose = (chosen: File | undefined) => {
    if (input.current) input.current.value = "";
    if (!chosen) return;
    setFile(chosen);
    void run.run(() => upload(chosen));
  };
  return <HostProfileDialog title={imageUrl ? `${noun}を編集` : `${noun}を追加`} busy={run.busy} onClose={onClose}>
    {imageUrl ? <div className="mt-4 grid place-items-center">
      <Image src={imageUrl} alt={imageAlt} width={148} height={148} unoptimized className={`size-[148px] object-cover ${round ? "rounded-full" : "rounded-[22%]"}`} />
    </div> : <p className="mt-1.5 text-meta text-muted">{noun === "ロゴ" ? "体験ページのホスト欄に出ます。" : "顔がはっきり見える写真がおすすめです。"}</p>}
    {confirming ? <div className="mt-5">
      <p className="text-body">{confirmRemove}</p>
      <div className="mt-3 grid gap-3">
        {run.canRecheck
          ? <button type="button" disabled={run.busy} onClick={run.check} className={PICK}>もう一度確認する</button>
          : <button type="button" disabled={run.busy} onClick={() => void run.run(remove)} className={PROFILE_BUTTON}>{run.busy ? "処理しています…" : "写真を外す"}</button>}
        <button type="button" disabled={run.busy} onClick={() => setConfirming(false)} className={PICK}>やめる</button>
      </div>
    </div> : <div className="mt-5 grid gap-3">
      <HostSharedPhotoOffer disabled={run.busy} onUse={choose} />
      <input ref={input} type="file" accept="image/jpeg,image/png" hidden onChange={(event) => choose(event.target.files?.[0])} />
      {run.canRecheck
        ? <button type="button" disabled={run.busy} onClick={run.check} className={PICK}>もう一度確認する</button>
        : <button type="button" disabled={run.busy} onClick={() => input.current?.click()} className={PICK}>{run.busy ? "保存しています…" : "端末から選ぶ"}</button>}
      {run.message && file && !run.canRecheck ? <button type="button" disabled={run.busy} onClick={() => choose(file)} className={PICK}>同じ画像をもう一度送る</button> : null}
      {imageUrl ? <button type="button" disabled={run.busy || run.canRecheck} onClick={() => { setFile(null); if (confirmRemove) setConfirming(true); else void run.run(remove); }} className={`${PICK} text-danger`}>削除</button> : null}
    </div>}
    <DialogMessage message={run.message} />
    <p className="mt-4 text-caption text-muted">{note}</p>
  </HostProfileDialog>;
}
