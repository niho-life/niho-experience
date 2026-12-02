/* eslint-disable @next/next/no-img-element -- authenticated private media cannot use the public image optimizer */
"use client";

import { useEffect, useId, useRef, useState } from "react";
import { writeApi } from "@/lib/write/api";
import type { WriteMediaAsset } from "@/lib/write/client-types";
import { guidePhotoSrc, photoFileProblem, uploadGuidePhoto } from "@/lib/write/photo-upload";

/**
 * 写真選び（#925）：すでに上げた写真を、小さな画像で並べる（名前の一覧にしない）。押すと、その写真が入る。
 * 新しい写真は、選ぶか、ここに置く（そのまま入る）。許諾・クレジット・権利の取り消しは出さない（上げたら、それだけで使える、#926）。
 * `dialog` 要素で、フォーカスを閉じ込め、外側・Esc・「閉じる」で閉じる（アップロード中は閉じない）。閉じたら、開いたボタンへフォーカスが戻る（`showModal` の既定）。
 */
export function WritePhotoPicker({ articleId, open, heading = "写真を選ぶ", initialAssets, onClose, onPick, onBusyChange }: {
  readonly articleId: string;
  readonly open: boolean;
  readonly heading?: string;
  readonly initialAssets: readonly WriteMediaAsset[];
  readonly onClose: () => void;
  /** 選んだ写真（上げた写真も、ここへ来る）。 */
  readonly onPick: (asset: WriteMediaAsset) => void;
  /** アップロード中は、保存や公開を待たせる。 */
  readonly onBusyChange: (busy: boolean) => void;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [assets, setAssets] = useState(initialAssets);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [retryFile, setRetryFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  // 開くたびに、上げてある写真を読み直す（別の画面で上げた写真も並ぶ）
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void writeApi<{ assets: WriteMediaAsset[] }>(`/write/api/guides/${encodeURIComponent(articleId)}/media`)
      .then((response) => { if (alive) { setAssets(response.assets); setLoadFailed(false); } }, () => { if (alive) setLoadFailed(true); });
    return () => { alive = false; };
  }, [open, articleId]);

  const upload = async (file: File | null) => {
    if (!file || busy) return;
    const problem = photoFileProblem(file);
    if (problem) { setError(problem); return; }
    setRetryFile(file); setBusy(true); onBusyChange(true); setError(""); setProgress(0);
    try {
      const response = await uploadGuidePhoto(articleId, file, setProgress);
      setAssets((items) => [response.asset, ...items.filter((item) => item.id !== response.asset.id)]);
      setRetryFile(null);
      onPick(response.asset);
    } catch { setError("アップロードできませんでした。通信を確認して、もう一度お試しください。"); }
    finally { setBusy(false); setProgress(null); onBusyChange(false); }
  };

  return (
    <dialog
      ref={dialog}
      className="write-modal write-picker"
      aria-labelledby={titleId}
      onCancel={(event) => { if (busy) event.preventDefault(); else onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}
      onClose={() => { setError(""); onClose(); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => { event.preventDefault(); setDragging(false); void upload(event.dataTransfer.files[0] ?? null); }}
    >
      <h2 id={titleId}>{heading}</h2>
      {assets.length ? (
        <ul className="write-picker-grid">
          {assets.map((asset, index) => (
            <li key={asset.id}>
              <button type="button" className="write-picker-item" disabled={busy} aria-label={`写真 ${index + 1}`} onClick={() => onPick(asset)}>
                <img src={guidePhotoSrc(articleId, asset.id)} alt="" width={asset.width} height={asset.height} loading="lazy" decoding="async" />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="write-help">{loadFailed ? "上げた写真を読み込めませんでした。新しい写真は、下から入れられます。" : "まだ写真がありません。下から入れてください。"}</p>}
      {assets.length && loadFailed ? <p className="write-help">最新の一覧を読み込めませんでした。</p> : null}
      <label className="write-picker-upload" data-dragging={dragging || undefined}>
        <span>{busy ? "アップロード中…" : "新しい写真を入れる"}</span>
        <small>{busy && progress !== null ? `${progress}%` : "JPEG / PNG（10MBまで）。ここに置いても入ります。"}</small>
        <input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={(event) => { const file = event.currentTarget.files?.[0] ?? null; event.currentTarget.value = ""; void upload(file); }} />
      </label>
      {busy ? <p role="status" className="sr-only">アップロード中 {progress ?? 0}%</p> : null}
      {error ? <p className="write-error" role="alert">{error}{retryFile ? <button type="button" className="write-fix-link" onClick={() => void upload(retryFile)}>もう一度</button> : null}</p> : null}
      <div className="write-modal-actions"><button type="button" disabled={busy} onClick={onClose}>閉じる</button></div>
    </dialog>
  );
}
