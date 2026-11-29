"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { hostApiPath, isProviderRequired, PROVIDER_REQUIRED_MESSAGE } from "@/lib/host/api-path";
import { canonicalPublicationJson } from "./publication-confirmation";
import { HostErrorMessage } from "./HostProviderRequired";
import { consoleButtonClass } from "./host-ui";

type Media = { id: string; previewUrl: string; altText: string };
type Guide = {
  collectionOverview: string;
  address: string;
  accessInstructions: string;
  entranceInstructions: string;
  mapUrl: string | null;
  photoAssetId: string | null;
  itemsToBring: string[];
  weatherPlan: string;
};
type VersionedGuide = { version: number | null; guide: Guide | null; updatedAtUtc: string | null };

const blankGuide = (): Guide => ({ collectionOverview: "", address: "", accessInstructions: "", entranceInstructions: "", mapUrl: null, photoAssetId: null, itemsToBring: [], weatherPlan: "" });

function guideMessage(status: number): string {
  if (status === 401) return "ログインの有効期限が切れました。再読み込みしてください。";
  if (status === 403) return "集合案内の編集はオーナーだけが行えます。";
  if (status === 404) return "Experienceの公開APIが利用できません。";
  if (status === 409) return "別の編集が先に保存されました。最新の内容を読み直してください。";
  return "読み込みまたは保存に失敗しました。時間をおいてもう一度お試しください。";
}

async function failureMessage(response: Response): Promise<string> {
  const body: unknown = await response.clone().json().catch(() => null);
  return isProviderRequired(response.status, body) ? PROVIDER_REQUIRED_MESSAGE : guideMessage(response.status);
}

/** A guide belongs to one experience and keeps its independent version from the page draft. */
export function useHostBookingGuide({ productId, providerId, owner, firstPhotoId }: { productId?: string; providerId: string | null; owner: boolean; firstPhotoId?: string }) {
  const [saved, setSaved] = useState<VersionedGuide | null>(null);
  const [draft, setDraft] = useState<Guide>(blankGuide);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const endpoint = productId ? hostApiPath(`/host/api/products/${encodeURIComponent(productId)}/booking-guide`, providerId) : null;
  const baseline = saved?.guide ?? { ...blankGuide(), photoAssetId: firstPhotoId ?? null };
  const dirty = saved !== null && canonicalPublicationJson(baseline) !== canonicalPublicationJson(draft);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!endpoint || signal?.aborted) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store", signal });
      if (signal?.aborted) return;
      if (!response.ok) throw new Error(await failureMessage(response));
      const value = await response.json() as { bookingGuide?: VersionedGuide };
      if (signal?.aborted) return;
      if (!value.bookingGuide) throw new Error(guideMessage(500));
      setSaved(value.bookingGuide);
      setDraft(value.bookingGuide.guide ? { ...value.bookingGuide.guide, itemsToBring: [...value.bookingGuide.guide.itemsToBring] } : { ...blankGuide(), photoAssetId: firstPhotoId ?? null });
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : guideMessage(500));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [endpoint, firstPhotoId]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) void load(controller.signal); });
    return () => controller.abort();
  }, [load]);

  function change<K extends keyof Guide>(key: K, value: Guide[K]) { setDraft((current) => ({ ...current, [key]: value })); }

  async function save() {
    if (!endpoint || !owner || !saved || busy || !dirty) return false;
    setBusy(true); setError(""); setNotice("");
    const guide: Guide = { ...draft, mapUrl: draft.mapUrl?.trim() || null, itemsToBring: draft.itemsToBring.map((item) => item.trim()).filter(Boolean) };
    try {
      const response = await fetch(endpoint, {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: saved.version, guide }),
      });
      if (!response.ok) throw new Error(await failureMessage(response));
      const value = await response.json() as { bookingGuide: VersionedGuide };
      setSaved(value.bookingGuide); setDraft(value.bookingGuide.guide ?? guide);
      setNotice("集合案内を保存しました。既存の予約には案内のスナップショットを作成し、今後の予約にも使います。");
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : guideMessage(500));
      return false;
    }
    finally { setBusy(false); }
  }

  const guide = saved?.guide;
  const guideEntries = [
    ["目印", Boolean(guide?.collectionOverview.trim())],
    ["住所", Boolean(guide?.address.trim())],
    ["道順", Boolean(guide?.accessInstructions.trim())],
    ["入口", Boolean(guide?.entranceInstructions.trim())],
    ["写真", Boolean(guide?.photoAssetId)],
    ["持ち物", Boolean(guide?.itemsToBring.some((item) => item.trim()))],
    ["雨天時", Boolean(guide?.weatherPlan.trim())],
    ["地図URL", Boolean(guide?.mapUrl?.trim())],
  ] as const;
  const hasGuide = guideEntries.some(([, present]) => present);
  return {
    saved, draft, loading, busy, error, notice, hasGuide, guideEntries, dirty, change, save, load,
    reset: () => { setDraft(baseline); setNotice(""); setError(""); },
  };
}

/** An editor section embedded in the experience sheet, sharing the guide's existing API version. */
export function HostBookingGuideFields({ model, productId, providerId, owner, media }: {
  model: ReturnType<typeof useHostBookingGuide>; productId: string; providerId: string | null; owner: boolean; media: readonly Media[];
}) {
  const { saved, draft, loading, busy, error, notice, load, change } = model;
  if (loading) return <p role="status" className="text-sm text-ink-soft">集合案内を読み込んでいます…</p>;
  const recovery = error ? <div className="space-y-2"><p role="alert" className="text-sm text-danger"><HostErrorMessage text={error} /></p><button type="button" disabled={busy} onClick={() => void load()} className={consoleButtonClass("secondary", "sm")}>再読み込み</button></div> : null;
  if (!saved) return recovery;
  const field = "mt-1 min-h-11 w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem]";
  return <div className="grid gap-4">
        <p className="text-sm text-ink-soft">この案内は体験ページや販売条件と別に保存されます。変更は公開・予約受付に影響しません。</p>
        <label className="text-sm font-bold">集合場所の目印<input className={field} disabled={!owner || busy || loading} maxLength={200} value={draft.collectionOverview} onChange={(event) => change("collectionOverview", event.target.value)} /></label>
        <label className="text-sm font-bold">住所<textarea className={field} disabled={!owner || busy || loading} rows={2} maxLength={500} value={draft.address} onChange={(event) => change("address", event.target.value)} /></label>
        <label className="text-sm font-bold">道順<textarea className={field} disabled={!owner || busy || loading} rows={3} maxLength={2000} value={draft.accessInstructions} onChange={(event) => change("accessInstructions", event.target.value)} /></label>
        <label className="text-sm font-bold">入口・外観の説明<textarea className={field} disabled={!owner || busy || loading} rows={3} maxLength={2000} value={draft.entranceInstructions} onChange={(event) => change("entranceInstructions", event.target.value)} /></label>
        <label className="text-sm font-bold">集合場所の写真<select className={field} disabled={!owner || busy || loading} value={draft.photoAssetId ?? ""} onChange={(event) => change("photoAssetId", event.target.value || null)}><option value="">写真を選んでください</option>{media.map((photo) => <option key={photo.id} value={photo.id}>{photo.altText || "写真"}</option>)}</select></label>
        {!media.length ? <p className="text-sm text-ink-soft">選べる権利確認済みの写真がありません。体験編集から写真を登録してから設定してください。</p> : null}
        {draft.photoAssetId ? <Image src={hostApiPath(`/host/api/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(draft.photoAssetId)}`, providerId)} alt="選択中の集合場所の写真" width={1200} height={800} unoptimized className="max-h-72 w-fit max-w-full rounded-xl object-cover" referrerPolicy="no-referrer" /> : null}
        <label className="text-sm font-bold">地図URL<input className={field} disabled={!owner || busy || loading} type="url" maxLength={2048} value={draft.mapUrl ?? ""} onChange={(event) => change("mapUrl", event.target.value || null)} /></label>
        <label className="text-sm font-bold">持ち物（1行に1つ）<textarea className={field} disabled={!owner || busy || loading} rows={4} maxLength={4000} value={draft.itemsToBring.join("\n")} onChange={(event) => change("itemsToBring", event.target.value.split("\n"))} /></label>
        <label className="text-sm font-bold">雨天時の案内<textarea className={field} disabled={!owner || busy || loading} rows={3} maxLength={2000} value={draft.weatherPlan} onChange={(event) => change("weatherPlan", event.target.value)} /></label>
        {!owner ? <p className="text-sm text-ink-soft">閲覧のみです。保存はオーナーが行えます。</p> : null}
        {recovery}
        {notice ? <p role="status" className="text-sm font-bold text-moss">{notice}</p> : null}
        {saved.updatedAtUtc ? <p className="text-xs text-muted">最終保存 {new Date(saved.updatedAtUtc).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}</p> : null}
  </div>;
}
