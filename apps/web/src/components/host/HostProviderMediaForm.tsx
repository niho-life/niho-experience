"use client";

import Image from "next/image";
import { useEffect, useId, useState } from "react";
import { hostApiPath, PROVIDER_REQUIRED_MESSAGE } from "@/lib/host/api-path";
import { HostErrorMessage } from "./HostProviderRequired";
import { HostSharedPhotoOffer } from "./HostSharedPhoto";
import { consoleButtonClass } from "./host-ui";

type Placement = "PROVIDER_PHOTO" | "BUSINESS_LOGO";
type ProviderMediaAsset = {
  id: string;
  placement: Placement;
  width: number;
  height: number;
  byteSize: number;
  altText: string;
  altTextJa: string;
  publicCredit: string | null;
  previewUrl: string;
};
type ProviderMediaCollection = { version: number; assets: ProviderMediaAsset[] };

const MEDIA_API = "/host/api/provider-media";
const FIELD = "mt-1 block w-full rounded-xl border border-line-strong bg-canvas px-3 py-2 text-[1rem] leading-relaxed md:text-[0.875rem] disabled:bg-sand";
const PLACEMENT_LABEL: Record<Placement, string> = { PROVIDER_PHOTO: "ホストの写真", BUSINESS_LOGO: "ホストのロゴ" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectionFrom(value: unknown): ProviderMediaCollection | null {
  if (!isRecord(value) || !isRecord(value.providerMedia)) return null;
  const { version, assets } = value.providerMedia;
  if (!Number.isSafeInteger(version) || Number(version) < 1 || !Array.isArray(assets) || assets.length > 2) return null;
  const parsed: ProviderMediaAsset[] = [];
  const placements = new Set<string>();
  for (const item of assets) {
    if (!isRecord(item) || typeof item.id !== "string" || (item.placement !== "PROVIDER_PHOTO" && item.placement !== "BUSINESS_LOGO")
      || placements.has(item.placement) || !Number.isSafeInteger(item.width) || !Number.isSafeInteger(item.height)
      || !Number.isSafeInteger(item.byteSize) || typeof item.altText !== "string" || typeof item.altTextJa !== "string"
      || (item.publicCredit !== null && typeof item.publicCredit !== "string")
      || typeof item.previewUrl !== "string" || !item.previewUrl.startsWith("/host/api/provider-media/")) return null;
    placements.add(item.placement);
    parsed.push(item as ProviderMediaAsset);
  }
  return { version: Number(version), assets: parsed };
}

function base64UrlUtf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function responseMessage(body: unknown, status: number): string {
  const error = isRecord(body) ? body.error : null;
  const code = typeof error === "string" ? error : isRecord(error) && typeof error.code === "string" ? error.code : "";
  if (code === "PROVIDER_REQUIRED") return PROVIDER_REQUIRED_MESSAGE;
  if (status === 401 || status === 403) return "このホストを編集する権限がありません。オーナーのアカウントで開いてください。";
  if (code === "VERSION_CONFLICT") return "別の画面でプロフィール画像が更新されました。再読込して最新の内容を確認してください。";
  if (status === 413) return "画像のサイズが大きすぎます。別の画像を選んでください。";
  if (status === 415) return "JPEG または PNG の画像を選んでください。";
  if (code === "PHOTO_RIGHTS_CONFIRMATION_REQUIRED") return "画像の公開権利を確認してください。";
  if (status >= 500 || code === "UNAVAILABLE") return "保存結果を確認できませんでした。最新の内容を再読込してください。";
  return "処理できませんでした。画像と入力内容を確認して、もう一度お試しください。";
}

async function readCollection(api: string, signal?: AbortSignal): Promise<ProviderMediaCollection> {
  const response = await fetch(api, { cache: "no-store", credentials: "same-origin", signal });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(responseMessage(body, response.status));
  const collection = collectionFrom(body);
  if (!collection) throw new Error("プロフィール画像を読み込めませんでした。再読込してください。");
  return collection;
}

export function HostProviderMediaForm({ providerId, providerKind, editable }: { providerId: string; providerKind: "PERSON" | "BUSINESS" | null; editable: boolean }) {
  const api = hostApiPath(MEDIA_API, providerId);
  const id = useId();
  const [collection, setCollection] = useState<ProviderMediaCollection | null>(null);
  const [draftAssets, setDraftAssets] = useState<ProviderMediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"save" | "upload" | "delete" | "reload" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsReload, setNeedsReload] = useState(false);
  const [chosenPlacement, setPlacement] = useState<Placement | null>(null);
  const placement = chosenPlacement ?? (providerKind === "PERSON" ? "PROVIDER_PHOTO" : "BUSINESS_LOGO");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [rights, setRights] = useState<{ file: File; providerId: string; placement: Placement } | null>(null);
  const [altText, setAltText] = useState("");
  const [altTextJa, setAltTextJa] = useState("");
  const [publicCredit, setPublicCredit] = useState("");

  const dirty = collection !== null && JSON.stringify(draftAssets.map(({ id: assetId, placement: kind, altText: en, altTextJa: ja, publicCredit: credit }) => ({ id: assetId, placement: kind, altText: en, altTextJa: ja, publicCredit: credit })))
    !== JSON.stringify(collection.assets.map(({ id: assetId, placement: kind, altText: en, altTextJa: ja, publicCredit: credit }) => ({ id: assetId, placement: kind, altText: en, altTextJa: ja, publicCredit: credit })));
  const rightsConfirmed = selectedFile !== null && rights?.file === selectedFile && rights.providerId === providerId && rights.placement === placement;
  const busyNow = loading || busy !== null;

  useEffect(() => {
    const controller = new AbortController();
    void readCollection(api, controller.signal).then((loaded) => {
      setCollection(loaded);
      setDraftAssets(loaded.assets);
      setError("");
    }).catch((reason: unknown) => {
      if (!(reason instanceof DOMException && reason.name === "AbortError")) setError(reason instanceof Error ? reason.message : "プロフィール画像を読み込めませんでした。");
    }).finally(() => setLoading(false));
    return () => controller.abort();
  }, [api]);

  const reload = async () => {
    if (dirty && !window.confirm("保存していない説明の変更を破棄して、最新のプロフィール画像を読み込みますか？")) return;
    setBusy("reload"); setError(""); setNotice("");
    try {
      const latest = await readCollection(api);
      setCollection(latest); setDraftAssets(latest.assets); setNeedsReload(false);
      setSelectedFile(null); setRights(null);
      setNotice("最新のプロフィール画像を読み込みました。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "プロフィール画像を読み込めませんでした。"); }
    finally { setBusy(null); }
  };

  const saveDescriptions = async () => {
    if (!collection || !dirty || busyNow) return;
    setBusy("save"); setError(""); setNotice("");
    try {
      const response = await fetch(api, {
        method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: collection.version, media: draftAssets.map(({ id: assetId, placement: kind, altText: en, altTextJa: ja, publicCredit: credit }) => ({ id: assetId, placement: kind, altText: en, altTextJa: ja, publicCredit: credit })) }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setNeedsReload(response.status === 409 || response.status >= 500);
        throw new Error(responseMessage(body, response.status));
      }
      const saved = collectionFrom(body);
      if (!saved) { setNeedsReload(true); throw new Error("保存結果を確認できませんでした。再読込してください。"); }
      setCollection(saved); setDraftAssets(saved.assets); setNotice("プロフィール画像の説明を保存しました。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "保存できませんでした。入力を保持しています。"); }
    finally { setBusy(null); }
  };

  const upload = async () => {
    if (!collection || !selectedFile || !rightsConfirmed || !altText.trim() || !altTextJa.trim() || dirty || busyNow) return;
    setBusy("upload"); setError(""); setNotice(""); setNeedsReload(false);
    try {
      const response = await fetch(hostApiPath(`${MEDIA_API}/upload`, providerId), {
        method: "POST", credentials: "same-origin",
        headers: {
          "content-type": selectedFile.type,
          "x-experience-photo-rights-confirmed": "true",
          "x-experience-photo-alt-text-utf8-base64url": base64UrlUtf8(altText),
          "x-experience-photo-alt-text-ja-utf8-base64url": base64UrlUtf8(altTextJa),
          "x-experience-media-placement": placement,
          "x-experience-provider-media-version": String(collection.version),
          ...(publicCredit.trim() ? { "x-experience-photo-credit-utf8-base64url": base64UrlUtf8(publicCredit.trim()) } : {}),
        },
        body: selectedFile,
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setNeedsReload(response.status === 409 || response.status >= 500);
        throw new Error(responseMessage(body, response.status));
      }
      const saved = collectionFrom(body);
      if (!saved) { setNeedsReload(true); throw new Error("保存結果を確認できませんでした。再読込してください。"); }
      setCollection(saved); setDraftAssets(saved.assets); setSelectedFile(null); setRights(null);
      setAltText(""); setAltTextJa(""); setPublicCredit("");
      setNotice(`${PLACEMENT_LABEL[placement]}を保存しました。公開中のすべての体験に反映されます。`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "画像を保存できませんでした。入力と画像を保持しています。"); }
    finally { setBusy(null); }
  };

  const remove = async (asset: ProviderMediaAsset) => {
    if (!collection || dirty || busyNow) return;
    if (!window.confirm(`ホストの公開中のすべての体験から「${PLACEMENT_LABEL[asset.placement]}」を削除しますか？`)) return;
    setBusy("delete"); setError(""); setNotice(""); setNeedsReload(false);
    try {
      const response = await fetch(hostApiPath(`${MEDIA_API}/${encodeURIComponent(asset.id)}`, providerId), {
        method: "DELETE", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: collection.version }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setNeedsReload(response.status === 409 || response.status >= 500);
        throw new Error(responseMessage(body, response.status));
      }
      const saved = collectionFrom(body);
      if (!saved) { setNeedsReload(true); throw new Error("削除結果を確認できませんでした。再読込してください。"); }
      setCollection(saved); setDraftAssets(saved.assets); setNotice("プロフィール画像を削除しました。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "画像を削除できませんでした。最新の内容を確認してください。"); }
    finally { setBusy(null); }
  };

  const updateDescription = (assetId: string, key: "altText" | "altTextJa" | "publicCredit", value: string) => {
    setDraftAssets((current) => current.map((asset) => asset.id === assetId ? { ...asset, [key]: key === "publicCredit" ? value.trim() ? value : null : value } : asset));
  };

  return <section aria-labelledby={`${id}-title`} className="mt-6 border-t border-line pt-5">
    <h2 id={`${id}-title`} className="text-base font-extrabold">ホストの写真・ロゴ</h2>
    {editable ? <p className="mt-2 text-sm leading-relaxed text-ink-soft">ここで設定した写真やロゴは、このホストの公開中のすべての体験に共通で反映されます。体験ごとの写真は、各体験の編集で設定します。</p> : null}
    {loading ? <p role="status" className="mt-3 text-sm text-muted">プロフィール画像を読み込んでいます…</p> : null}
    {collection && !collection.assets.length ? <p className="mt-3 text-sm text-muted">ホストの写真・ロゴはまだ設定されていません。</p> : null}
    {draftAssets.map((asset) => <div key={asset.id} className="mt-3 grid gap-3 border-t border-line pt-3 sm:grid-cols-[5rem_1fr]">
      <Image src={asset.previewUrl} alt={asset.altTextJa} width={80} height={80} unoptimized className="size-20 rounded-lg object-cover" />
      <div className="grid gap-3">
        <p className="font-bold">{PLACEMENT_LABEL[asset.placement]}</p>
        {editable ? <>
          <label className="block text-sm font-bold text-ink-soft">英語の説明<input value={asset.altText} maxLength={500} disabled={busyNow} onChange={(event) => updateDescription(asset.id, "altText", event.target.value)} className={FIELD} /></label>
          <label className="block text-sm font-bold text-ink-soft">日本語の説明<input value={asset.altTextJa} maxLength={500} disabled={busyNow} onChange={(event) => updateDescription(asset.id, "altTextJa", event.target.value)} className={FIELD} /></label>
          <label className="block text-sm font-bold text-ink-soft">クレジット <span className="font-normal text-muted">任意</span><input value={asset.publicCredit ?? ""} maxLength={300} disabled={busyNow} onChange={(event) => updateDescription(asset.id, "publicCredit", event.target.value)} className={FIELD} /></label>
          <button type="button" disabled={busyNow || dirty} onClick={() => void remove(asset)} className={`${consoleButtonClass("ghost", "sm")} justify-self-start text-danger disabled:opacity-50`}>{busy === "delete" ? "削除中…" : "すべての体験から削除"}</button>
        </> : <p className="text-sm text-ink-soft">{asset.altTextJa}</p>}
      </div>
    </div>)}
    {editable && collection && draftAssets.length ? <button type="button" disabled={!dirty || busyNow} onClick={() => void saveDescriptions()} className={`${consoleButtonClass("secondary")} mt-3 disabled:opacity-50`}>{busy === "save" ? "保存中…" : "説明を保存"}</button> : null}
    {editable && collection ? <div className="mt-5 border-t border-line pt-4">
      <h3 className="font-bold">写真・ロゴを追加</h3>
      <p className="mt-1 text-sm text-ink-soft">同じ用途の画像がある場合は、新しい画像に差し替わります。</p>
      <label className="mt-3 block text-sm font-bold text-ink-soft">写真の用途<select value={placement} disabled={busyNow} onChange={(event) => { setPlacement(event.target.value as Placement); setRights(null); }} className={FIELD}><option value="PROVIDER_PHOTO">ホストの写真</option><option value="BUSINESS_LOGO">ホストのロゴ</option></select></label>
      <div className="mt-3"><HostSharedPhotoOffer disabled={busyNow} onUse={(file) => { setSelectedFile(file); setRights(null); }} /></div>
      <label className="mt-3 block text-sm font-bold text-ink-soft">端末から選ぶ<input type="file" accept="image/jpeg,image/png" disabled={busyNow} onChange={(event) => { setSelectedFile(event.target.files?.[0] ?? null); setRights(null); }} className="mt-1 block max-w-full font-normal" /></label>
      {selectedFile ? <p className="mt-2 break-all text-sm text-ink-soft">選択中: {selectedFile.name}</p> : null}
      <label className="mt-3 block text-sm font-bold text-ink-soft">英語の説明<input value={altText} maxLength={500} disabled={busyNow} onChange={(event) => setAltText(event.target.value)} className={FIELD} /></label>
      <label className="mt-3 block text-sm font-bold text-ink-soft">日本語の説明<input value={altTextJa} maxLength={500} disabled={busyNow} onChange={(event) => setAltTextJa(event.target.value)} className={FIELD} /></label>
      <label className="mt-3 block text-sm font-bold text-ink-soft">クレジット <span className="font-normal text-muted">任意</span><input value={publicCredit} maxLength={300} disabled={busyNow} onChange={(event) => setPublicCredit(event.target.value)} className={FIELD} /></label>
      <label className="mt-3 flex items-start gap-2 text-sm leading-relaxed"><input type="checkbox" checked={rightsConfirmed} disabled={busyNow || !selectedFile} onChange={(event) => setRights(event.target.checked && selectedFile ? { file: selectedFile, providerId, placement } : null)} className="mt-1" /><span>この画像を「{PLACEMENT_LABEL[placement]}」としてホストの公開中の体験に掲載する権利があり、権利者と写っている方から明示的な許諾を得ています。</span></label>
      {dirty ? <p className="mt-2 text-sm text-warn">先に現在の写真の説明を保存してください。</p> : null}
      <button type="button" disabled={busyNow || dirty || !selectedFile || !rightsConfirmed || !altText.trim() || !altTextJa.trim()} onClick={() => void upload()} className={`${consoleButtonClass("primary")} mt-4 disabled:opacity-50`}>{busy === "upload" ? "保存中…" : `${PLACEMENT_LABEL[placement]}を追加・差し替え`}</button>
    </div> : null}
    {error ? <div className="mt-3 rounded-xl bg-danger-pale p-3 text-sm text-danger"><p role="alert"><HostErrorMessage text={error} /></p>{needsReload ? <button type="button" disabled={busyNow} onClick={() => void reload()} className={`${consoleButtonClass("secondary", "sm")} mt-2`}>再読込して最新状態を確認</button> : null}</div> : null}
    {notice ? <p role="status" className="mt-3 text-sm font-bold text-moss">{notice}</p> : null}
  </section>;
}
