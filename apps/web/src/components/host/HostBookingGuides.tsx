"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { hostApiPath, isProviderRequired, PROVIDER_REQUIRED_MESSAGE } from "@/lib/host/api-path";
import { canonicalPublicationJson } from "./publication-confirmation";
import { HostErrorMessage } from "./HostProviderRequired";
import { HostNotice } from "./HostNotice";
import { hostErrorText } from "./host-request-error";
import { guideSavedNotice } from "./publication-save-effect";
import { consoleButtonClass, hostActionClass } from "./host-ui";
import { FieldProblem } from "./HostEditorParts";
import { HostSegmented } from "./HostSegmented";
import { blankGuideText, comparableGuide, englishProblem, GUIDE_MISSING_WHILE_OPEN, guideForSave, guideLanguageNote, hasEnglishText, type GuideText, type GuideWithEnglish } from "./publication-guide-languages";

type Media = { id: string; previewUrl: string; altText: string };
/** 上の組が日本語（今までの案内）、`en` が任意の英語の組（#887）。地図と写真は共通。 */
type Guide = GuideWithEnglish;
type VersionedGuide = { version: number | null; guide: Guide | null; updatedAtUtc: string | null };

const blankGuide = (): Guide => ({ collectionOverview: "", address: "", accessInstructions: "", entranceInstructions: "", mapUrl: null, photoAssetId: null, itemsToBring: [], weatherPlan: "" });

function guideMessage(status: number): string {
  if (status === 401) return "ログインの有効期限が切れました。再読み込みしてください。";
  if (status === 403) return "集合案内の編集はオーナーだけが行えます。";
  if (status === 404) return "この体験の集合案内が見つかりません。読み込み直してください。";
  if (status === 409) return "別の編集が先に保存されました。";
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
  /** Someone saved a newer guide first (409). The input stays; the host chooses what to do with it (#867). */
  const [conflict, setConflict] = useState(false);
  const endpoint = productId ? hostApiPath(`/host/api/products/${encodeURIComponent(productId)}/booking-guide`, providerId) : null;
  const baseline = saved?.guide ?? { ...blankGuide(), photoAssetId: firstPhotoId ?? null };
  // 英語の組を書いて消した、は変更ではない（空なら、持たないものとして比べる）。
  const dirty = saved !== null && canonicalPublicationJson(comparableGuide(baseline)) !== canonicalPublicationJson(comparableGuide(draft));

  /** Reads the saved guide. `keepDraft` moves only the baseline (and the version the next save is checked against): what was typed stays. */
  const load = useCallback(async (signal?: AbortSignal, keepDraft = false) => {
    if (!endpoint || signal?.aborted) return false;
    if (!keepDraft) setLoading(true);
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store", signal });
      if (signal?.aborted) return false;
      if (!response.ok) throw new Error(await failureMessage(response));
      const value = await response.json() as { bookingGuide?: VersionedGuide };
      if (signal?.aborted) return false;
      if (!value.bookingGuide) throw new Error(guideMessage(500));
      setSaved(value.bookingGuide);
      if (!keepDraft) setDraft(value.bookingGuide.guide ? { ...value.bookingGuide.guide, itemsToBring: [...value.bookingGuide.guide.itemsToBring] } : { ...blankGuide(), photoAssetId: firstPhotoId ?? null });
      return true;
    } catch (reason) {
      if (!signal?.aborted) setError(hostErrorText(reason, "集合案内を読み込めませんでした。読み直してください。"));
      return false;
    } finally {
      if (!signal?.aborted && !keepDraft) setLoading(false);
    }
  }, [endpoint, firstPhotoId]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) void load(controller.signal); });
    return () => controller.abort();
  }, [load]);

  function change<K extends keyof Guide>(key: K, value: Guide[K]) { setDraft((current) => ({ ...current, [key]: value })); }
  /** 言語の組の言葉を直す：日本語は上の組、英語は `en`（無ければ空の組から）。 */
  function changeText<K extends keyof GuideText>(locale: "en" | "ja", key: K, value: GuideText[K]) {
    setDraft((current) => locale === "en" ? { ...current, en: { ...(current.en ?? blankGuideText()), [key]: value } } : { ...current, [key]: value });
  }

  /** Saves the guide. The words to show afterwards (what reaches the bookings already made), or null when it was not saved. */
  async function save(): Promise<string | null> {
    if (!endpoint || !owner || !saved || busy || !dirty || conflict) return null;
    const firstSave = saved.version === null;
    // 英語の組に書いたのに目印が空：サーバーに送る前に、その欄の下で言う（入力は残る）。
    if (englishProblem(draft.en)) { setError(englishProblem(draft.en)!); return null; }
    setBusy(true); setError(""); setNotice("");
    const guide: Guide = guideForSave(draft);
    try {
      const response = await fetch(endpoint, {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedVersion: saved.version, guide }),
      });
      if (response.status === 409) { setConflict(true); return null; }
      if (!response.ok) throw new Error(await failureMessage(response));
      const value = await response.json() as { bookingGuide: VersionedGuide };
      setSaved(value.bookingGuide); setDraft(value.bookingGuide.guide ?? guide);
      const words = guideSavedNotice(firstSave);
      setNotice(words);
      return words;
    } catch (reason) {
      setError(hostErrorText(reason, "保存の結果を確認できません。入力は残しています。もう一度「保存」を押してください。"));
      return null;
    }
    finally { setBusy(false); }
  }

  /** 「自分の入力を残して続ける」: take the newer version as the one the next save is checked against, keep what was typed. */
  async function keepMine() {
    if (busy || !endpoint) return;
    setBusy(true);
    try {
      if (await load(undefined, true)) {
        setConflict(false);
        setNotice("最新の保存を基準に、入力を残しました。「保存」を押すと、この入力で上書きします。");
      }
    } finally { setBusy(false); }
  }
  /** 「入力を破棄して最新を読み込む」: the only path that replaces what was typed. */
  async function useLatest() {
    if (busy || !endpoint) return;
    setBusy(true);
    try {
      if (await load()) { setConflict(false); setNotice("最新の集合案内を読み込みました。"); }
    } finally { setBusy(false); }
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
    saved, draft, loading, busy, error, notice, conflict, hasGuide, guideEntries, dirty, change, changeText, save, load, keepMine, useLatest,
    reset: () => { setDraft(baseline); setNotice(""); setError(""); setConflict(false); },
  };
}

/** An editor section embedded in the experience sheet, sharing the guide's existing API version. */
export function HostBookingGuideFields({ model, productId, providerId, owner, media, bookingOpen = false }: {
  model: ReturnType<typeof useHostBookingGuide>; productId: string; providerId: string | null; owner: boolean; media: readonly Media[];
  /** 予約を受け付けている。案内がまだ無ければ、「入れると、確定した人にすぐ見えます」と言う。 */
  bookingOpen?: boolean;
}) {
  const { saved, draft, loading, busy, error, notice, conflict, dirty, load, change, changeText } = model;
  // 編集する言語：体験の編集と同じ「英語｜日本語」の切替。初めは日本語（上の組。保存に必要なのは、こちら）。
  const [locale, setLocale] = useState<"en" | "ja">("ja");
  if (loading) return <p role="status" className="text-body text-muted">集合案内を読み込んでいます…</p>;
  // 読み直すと入力が消える（読み込めなかったときは消す入力が無い）。書きかけがあるときは、読み直しを出さない。
  const recovery = error ? <div className="space-y-2"><p role="alert" className="text-body text-danger"><HostErrorMessage text={error} /></p>{!saved || !dirty ? <button type="button" disabled={busy} onClick={() => void load()} className={consoleButtonClass("secondary", "sm")}>再読み込み</button> : conflict ? null : <p className="text-meta text-muted">入力は残しています。もう一度「保存」を押してください。</p>}</div> : null;
  const conflictNotice = conflict ? <HostNotice tone="stop">
    <span className="block">別の編集が先に保存されました。入力は残しています。どちらを使うか選んでください。</span>
    <span className="mt-3 flex flex-wrap items-center gap-3">
      <button type="button" disabled={busy} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`} onClick={() => void model.keepMine()}>自分の入力を残して続ける</button>
      <button type="button" disabled={busy} className={`${hostActionClass("outline", { small: true })} disabled:opacity-55`} onClick={() => void model.useLatest()}>入力を破棄して最新を読み込む</button>
    </span>
  </HostNotice> : null;
  if (!saved) return recovery;
  const field = "mt-1 min-h-11 w-full rounded-lg border border-line bg-white px-3 py-2 text-body";
  const view: GuideText = locale === "en" ? (draft.en ?? blankGuideText()) : draft;
  const overviewProblem = locale === "en" ? englishProblem(draft.en) : null;
  return <div className="grid gap-4">
        {conflictNotice}
        {recovery}
        {notice ? <p role="status" className="text-body  text-moss">{notice}</p> : null}
        <p className="text-body text-muted">この案内は体験ページや販売条件と別に保存されます。変更は公開・予約受付に影響しません。</p>
        {saved.guide === null && bookingOpen ? <HostNotice tone="quiet">{GUIDE_MISSING_WHILE_OPEN}</HostNotice> : null}
        <HostSegmented stretch label="案内の言語" current={locale} onSelect={(key) => setLocale(key as "en" | "ja")}
          items={[{ key: "en", label: hasEnglishText(draft.en) ? "英語" : "英語（まだ書いていません）" }, { key: "ja", label: "日本語" }]} />
        <p className="text-body text-muted" data-guide-language-note>{guideLanguageNote(locale, draft.en)}</p>
        <label className="text-label ">{locale === "en" ? "集合場所の目印（英語）" : "集合場所の目印"}<input className={`${field}${overviewProblem ? " border-warn bg-warn-pale" : ""}`} lang={locale} aria-invalid={overviewProblem ? true : undefined} aria-describedby={overviewProblem ? "guide-en-overview-problem" : undefined} disabled={!owner || busy || loading} maxLength={200} value={view.collectionOverview} onChange={(event) => changeText(locale, "collectionOverview", event.target.value)} /></label>
        {overviewProblem ? <FieldProblem id="guide-en-overview-problem">{overviewProblem}</FieldProblem> : null}
        <label className="text-label ">{locale === "en" ? "住所（英語）" : "住所"}<textarea className={field} lang={locale} disabled={!owner || busy || loading} rows={2} maxLength={500} value={view.address} onChange={(event) => changeText(locale, "address", event.target.value)} /></label>
        <label className="text-label ">{locale === "en" ? "道順（英語）" : "道順"}<textarea className={field} lang={locale} disabled={!owner || busy || loading} rows={3} maxLength={2000} value={view.accessInstructions} onChange={(event) => changeText(locale, "accessInstructions", event.target.value)} /></label>
        <label className="text-label ">{locale === "en" ? "入口・外観の説明（英語）" : "入口・外観の説明"}<textarea className={field} lang={locale} disabled={!owner || busy || loading} rows={3} maxLength={2000} value={view.entranceInstructions} onChange={(event) => changeText(locale, "entranceInstructions", event.target.value)} /></label>
        <label className="text-label ">集合場所の写真<select className={field} disabled={!owner || busy || loading} value={draft.photoAssetId ?? ""} onChange={(event) => change("photoAssetId", event.target.value || null)}><option value="">写真を選んでください</option>{media.map((photo) => <option key={photo.id} value={photo.id}>{photo.altText || "写真"}</option>)}</select></label>
        {!media.length ? <p className="text-body text-muted">選べる権利確認済みの写真がありません。体験編集から写真を登録してから設定してください。</p> : null}
        {draft.photoAssetId ? <Image src={hostApiPath(`/host/api/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(draft.photoAssetId)}`, providerId)} alt="選択中の集合場所の写真" width={1200} height={800} unoptimized className="max-h-72 w-fit max-w-full rounded-xl object-cover" referrerPolicy="no-referrer" /> : null}
        <label className="text-label ">地図URL<input className={field} disabled={!owner || busy || loading} type="url" maxLength={2048} value={draft.mapUrl ?? ""} onChange={(event) => change("mapUrl", event.target.value || null)} /></label>
        <label className="text-label ">{locale === "en" ? "持ち物（英語・1行に1つ）" : "持ち物（1行に1つ）"}<textarea className={field} lang={locale} disabled={!owner || busy || loading} rows={4} maxLength={4000} value={view.itemsToBring.join("\n")} onChange={(event) => changeText(locale, "itemsToBring", event.target.value.split("\n"))} /></label>
        <label className="text-label ">{locale === "en" ? "雨天時の案内（英語）" : "雨天時の案内"}<textarea className={field} lang={locale} disabled={!owner || busy || loading} rows={3} maxLength={2000} value={view.weatherPlan} onChange={(event) => changeText(locale, "weatherPlan", event.target.value)} /></label>
        {!owner ? <p className="text-body text-muted">閲覧のみです。保存はオーナーが行えます。</p> : null}
        {saved.updatedAtUtc ? <p className="text-meta text-muted">最終保存 {new Date(saved.updatedAtUtc).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}</p> : null}
  </div>;
}
