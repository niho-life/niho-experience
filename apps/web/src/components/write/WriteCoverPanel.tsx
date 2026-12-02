/* eslint-disable @next/next/no-img-element -- private authenticated cover preview */
"use client";

import { useRef, useState, type RefObject } from "react";
import type { WriteCover, WriteMediaAsset } from "@/lib/write/client-types";
import { guidePhotoSrc, photoFileProblem, uploadGuidePhoto } from "@/lib/write/photo-upload";
import { WritePhotoPicker } from "./WritePhotoPicker";

/** 選んだ写真から、保存するカバーを作る。クレジットと許諾の記録は、サーバーが入れる（上げた写真の記録から、#926）ので、ここでは写真の記録をそのまま持つだけ。 */
export const coverOf = (asset: WriteMediaAsset, alt = ""): WriteCover => ({ assetId: asset.id, alt, credit: asset.publicCredit ?? "", webConfirmed: asset.webConfirmed });

/**
 * カバー写真（右の列の上、#925）：大きな写真に「入れ替える・はずす」、写真の説明（任意。空なら題を使う）。無いときは「写真を選ぶ」（押す・置く）。
 * 写真選びは、すでに上げた写真を小さな画像で並べる（`WritePhotoPicker`）。許諾・クレジット・権利の取り消しは出さない。
 */
export function WriteCoverPanel({ articleId, cover, initialAssets, assetsAvailable, disabled, sectionRef, onChange, onBusyChange }: {
  readonly articleId: string;
  readonly cover: WriteCover | null;
  readonly initialAssets: readonly WriteMediaAsset[];
  /** 写真の一覧を読み込めていないとき、いまのカバーを保って、操作を止める。 */
  readonly assetsAvailable: boolean;
  readonly disabled: boolean;
  /** 公開の確認から、この欄へ行くための場所。 */
  readonly sectionRef: RefObject<HTMLDivElement | null>;
  readonly onChange: (cover: WriteCover | null) => void;
  readonly onBusyChange: (busy: boolean) => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const dropBusy = useRef(false);
  const stopped = disabled || !assetsAvailable;

  const drop = async (file: File | null) => {
    if (!file || stopped || dropBusy.current) return;
    const problem = photoFileProblem(file);
    if (problem) { setError(problem); return; }
    dropBusy.current = true; onBusyChange(true); setError(""); setProgress(0);
    try {
      const response = await uploadGuidePhoto(articleId, file, setProgress);
      onChange(coverOf(response.asset, cover?.assetId === response.asset.id ? cover.alt : ""));
      focusPhoto();
    } catch { setError("アップロードできませんでした。通信を確認して、もう一度お試しください。"); }
    finally { dropBusy.current = false; onBusyChange(false); setProgress(null); }
  };
  const onDragOver = (event: React.DragEvent) => { if (!stopped && event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } };
  /** 写真を入れたら、いま出た「入れ替える」へフォーカスを置く（押したボタンは、入れ替わって無くなる）。 */
  const focusPhoto = () => requestAnimationFrame(() => sectionRef.current?.querySelector<HTMLElement>(".write-cover-photo-actions button")?.focus());
  const choose = (asset: WriteMediaAsset) => { setPickerOpen(false); onChange(coverOf(asset, cover?.assetId === asset.id ? cover.alt : "")); focusPhoto(); };

  return (
    <div ref={sectionRef} className="write-cover" tabIndex={-1} data-dragging={dragging || undefined} onDragOver={onDragOver} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); void drop(event.dataTransfer.files[0] ?? null); }}>
      {!assetsAvailable ? <p className="write-help">写真を読み込めないため、いまのカバーを保って、操作を止めています。</p> : null}
      {cover ? (
        <>
          <div className="write-cover-photo">
            <img src={guidePhotoSrc(articleId, cover.assetId)} alt={cover.alt} />
            <div className="write-cover-photo-actions">
              <button type="button" disabled={stopped} onClick={() => setPickerOpen(true)}>入れ替える</button>
              <button type="button" disabled={stopped} onClick={() => onChange(null)}>はずす</button>
            </div>
          </div>
          <label className="write-cover-alt">写真の説明（任意）
            <input maxLength={300} value={cover.alt} disabled={stopped} onChange={(event) => onChange({ ...cover, alt: event.target.value })} />
          </label>
          <p className="write-help">目の見えない方と検索のための一言です。空なら、題を使います。</p>
        </>
      ) : (
        <button type="button" className="write-cover-empty" disabled={stopped} onClick={() => setPickerOpen(true)}>
          <b>写真を選ぶ</b>
          <small>ここに置いても入ります</small>
        </button>
      )}
      {progress !== null ? <p className="write-help" role="status">アップロード中 {progress}%</p> : null}
      {error ? <p className="write-error" role="alert">{error}</p> : null}
      {assetsAvailable ? <WritePhotoPicker articleId={articleId} open={pickerOpen} heading="カバー写真を選ぶ" initialAssets={initialAssets} onClose={() => setPickerOpen(false)} onPick={choose} onBusyChange={onBusyChange} /> : null}
    </div>
  );
}
