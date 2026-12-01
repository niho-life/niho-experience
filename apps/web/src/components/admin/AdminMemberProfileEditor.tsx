"use client";

import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import type { MemberProfilePhoto, MemberProfileState, MemberProfileText, MemberProxyMethod } from "@niho-experience/experience-store";
import { consoleButtonClass } from "@/components/host/host-ui";

const INPUT = "text-body mt-1 block min-h-11 w-full rounded-xl border border-line-strong bg-canvas px-3 py-2  text-ink";
const MAX = { name: 40, role: 80, area: 40, quote: 160, ja: 1200, en: 1500, alt: 500, credit: 300 };
const EMPTY: MemberProfileText = { role: null, area: null, quote: null, intro: null };
const FIELDS = [["role", "肩書"], ["area", "エリア"], ["quote", "ひとこと"], ["intro", "紹介文"]] as const;
/** The office types only these; the area and the one-line quote are kept as saved and not shown anywhere (#835). */
const INPUT_FIELDS = FIELDS.filter(([field]) => field === "role" || field === "intro");

function Check({ checked, set, children }: { checked: boolean; set: (checked: boolean) => void; children: ReactNode }) {
  return <label className="flex items-start gap-2 py-1 text-label"><input type="checkbox" checked={checked} onChange={(event) => set(event.target.checked)} className="mt-0.5 size-4 shrink-0" /><span>{children}</span></label>;
}

function TextFields({ locale, value, onChange }: { locale: "ja" | "en"; value: MemberProfileText; onChange: (value: MemberProfileText) => void }) {
  return <div className="grid gap-3 sm:grid-cols-2">{INPUT_FIELDS.map(([field, label]) => {
    const update = (next: string) => onChange({ ...value, [field]: next || null });
    if (field === "intro") return <label key={field} className="text-label  sm:col-span-2">{label}
      {locale === "ja" ? <span className="text-meta ml-2  text-muted">200字くらいが目安</span> : null}
      <textarea className={INPUT} rows={5} maxLength={MAX[locale]} value={value[field] ?? ""} onChange={(event) => update(event.target.value)} />
      <span className="mt-1 block text-right text-meta  text-muted">{[...(value[field] ?? "")].length} / {MAX[locale]}字</span>
    </label>;
    return <label key={field} className={["text-label", (`  ${field === "quote" ? "sm:col-span-2" : ""}`)].filter(Boolean).join(" ")}>{label}<input className={INPUT} maxLength={MAX[field]} value={value[field] ?? ""} onChange={(event) => update(event.target.value)} /></label>;
  })}</div>;
}

class ProfileRequestError extends Error {
  constructor(readonly status: number) { super(String(status)); }
}

function messageFor(status: number | undefined): string {
  if (status === 401 || status === 403) return "現在の権限では操作できません。ログイン状態と編集の許可を確認してください。";
  if (status === 409) return "他の画面で内容が変わりました。「再読み込み」で現在の内容を確認してください。";
  if (status === 413) return "写真のサイズが大きすぎます。";
  if (status === 415) return "JPEG または PNG の写真を選んでください。";
  if (status === 400 || status === 422) return "入力内容と同意を確認してください。英語を公開する場合は、日本語に入力したすべての項目の英語を確認してください。";
  return "操作結果を確認できませんでした。再読み込みして現在の状態を確認してください。";
}

function sameText(a: MemberProfileText, b: MemberProfileText): boolean {
  return FIELDS.every(([field]) => (a[field]?.trim() || null) === b[field]);
}

/** The office's proxy entry and proxy publication of a member profile (#835 leaves the Admin flow as it is, minus the area and the quote). */
export function AdminMemberProfileEditor({ api, changed }: { api: string; changed?: () => void }) {
  const [state, setState] = useState<MemberProfileState | null>(null);
  const [name, setName] = useState("");
  const [ja, setJa] = useState<MemberProfileText>(EMPTY);
  const [photo, setPhoto] = useState<MemberProfilePhoto | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rights, setRights] = useState(false);
  const [profileConsent, setProfileConsent] = useState(false);
  const [photoConsent, setPhotoConsent] = useState(false);
  const [verification, setVerification] = useState(false);
  const [method, setMethod] = useState<MemberProxyMethod | "">("");
  const [proxyConfirmed, setProxyConfirmed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [reload, setReload] = useState(0);
  const [requiresReload, setRequiresReload] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const saved = state?.draft;
  const publication = state?.publication;
  const permission = state?.proxyPermission;
  const dirty = name.trim() !== (saved?.name ?? "") || !sameText(ja, saved?.ja ?? EMPTY)
    || JSON.stringify(photo) !== JSON.stringify(saved?.photo ?? null);
  const canPublish = saved && !dirty && Boolean(saved.ja.intro) && saved.photoReady;

  function replaceForm(next: MemberProfileState) {
    setState(next);
    setName(next.draft?.name ?? "");
    setJa(next.draft?.ja ?? EMPTY);
    setPhoto(next.draft?.photo ?? null);
    setProfileConsent(false);
    setPhotoConsent(false);
    setVerification(false);
    setProxyConfirmed(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    void fetch(api, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new ProfileRequestError(response.status);
      const next = await response.json() as MemberProfileState;
      if (!controller.signal.aborted) { replaceForm(next); setFeedback(null); setRequiresReload(false); }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) {
        const status = reason instanceof ProfileRequestError ? reason.status : undefined;
        if (status === 401 || status === 403) setState(null);
        setFeedback({ text: messageFor(status), error: true });
      }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [api, reload]);

  async function perform<T>(path: string, options: RequestInit, onSuccess: (next: T) => void, done: string) {
    if (busy || requiresReload) return;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await fetch(path, { ...options, cache: "no-store" });
      if (!response.ok) throw new ProfileRequestError(response.status);
      onSuccess(await response.json() as T);
      setFeedback({ text: done, error: false });
    } catch (reason) {
      const status = reason instanceof ProfileRequestError ? reason.status : undefined;
      if (status === 401 || status === 403) { setState(null); setName(""); setJa(EMPTY); setPhoto(null); }
      if (status === 409 || status === undefined || status >= 500) setRequiresReload(true);
      setFeedback({ text: messageFor(status), error: true });
    } finally { setBusy(false); }
  }

  const json = (method: "POST" | "PUT", body: object): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const update = (body: object, done: string, notify = false) => perform<MemberProfileState>(api, json("POST", body), (next) => {
    if (notify) { replaceForm(next); changed?.(); }
    else { setState(next); setProxyConfirmed(false); setProfileConsent(false); setPhotoConsent(false); }
  }, done);
  const save = () => perform<MemberProfileState>(api, json("PUT", {
    name, ja, en: null, photo, expectedVersion: saved?.version ?? null,
  }), replaceForm, "下書きを保存しました。");
  const uploadPhoto = () => {
    if (!file || !rights || !saved || dirty) return;
    void perform<MemberProfileState>(`${api}/photo`, {
      method: "POST", body: file,
      headers: { "content-type": file.type, "x-experience-photo-rights-confirmed": "true", "x-experience-profile-version": String(saved.version) },
    }, (next) => { replaceForm(next); setFile(null); setRights(false); }, "写真を下書きに追加しました。");
  };
  const methodSelect = <label className="block text-label ">確認方法<select className={INPUT} value={method} onChange={(event) => setMethod(event.target.value as MemberProxyMethod | "")}>
    <option value="">選択してください</option><option value="ORAL">口頭</option><option value="WRITTEN">書面</option>
  </select></label>;

  return <div className="space-y-4">
    {busy && !state ? <p role="status" className="text-body text-muted">読み込み中です…</p> : null}
    {state ? <>
      <div className="text-body text-muted"><strong>{publication?.visible ? "公開中" : "非公開"}</strong>{publication?.visible && publication.english ? "・英語版あり" : ""}
        {publication && saved && publication.version !== saved.version ? <span className="ml-2">公開版に反映していない下書きがあります</span> : null}
      </div>
      {!permission ? <fieldset disabled={busy || requiresReload} className="space-y-3 rounded-xl border border-line p-3">
        <legend className="px-1 text-label ">本人の代理入力許可</legend>
        {methodSelect}
        <Check checked={proxyConfirmed} set={setProxyConfirmed}>本人が事務局による下書き入力を許可したことを確認しました。</Check>
        <button type="button" className={consoleButtonClass("secondary", "sm")} disabled={!proxyConfirmed || !method} onClick={() => void update({ action: "proxyPermission", granted: true, method }, "本人の代理入力許可を記録しました。", true)}>許可を記録する</button>
      </fieldset> : null}
      {permission ? <>
        <fieldset disabled={busy || requiresReload} className="space-y-4">
          <label className="block text-label ">掲載する名前<input className={INPUT} value={name} maxLength={MAX.name} onChange={(event) => setName(event.target.value)} /></label>
          <TextFields locale="ja" value={ja} onChange={setJa} />
          <div className="space-y-3 border-t border-line pt-3">
            <h3 className="text-heading ">写真</h3>
            {photo && saved?.photoReady ? <Image src={`${api}/photo?assetId=${encodeURIComponent(photo.assetId)}`} unoptimized width={96} height={96} className="size-24 rounded-xl object-cover" alt={photo.alt} /> : null}
            {photo ? <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-label ">写真の説明<input className={INPUT} maxLength={MAX.alt} value={photo.alt} onChange={(event) => setPhoto({ ...photo, alt: event.target.value })} /></label>
              <label className="text-label ">クレジット（任意）<input className={INPUT} maxLength={MAX.credit} value={photo.credit ?? ""} onChange={(event) => setPhoto({ ...photo, credit: event.target.value || null })} /></label>
              <button type="button" className={`justify-self-start ${consoleButtonClass("secondary", "sm")}`} onClick={() => setPhoto(null)}>下書きから写真を外す</button>
            </div> : null}
            {saved && !dirty ? <div className="space-y-2">
              <label className="block text-label">JPEG または PNG<input key={saved.version} className="mt-1 block w-full" type="file" accept="image/jpeg,image/png" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setRights(false); }} /></label>
              {file ? <Check checked={rights} set={setRights}>この写真を掲載する権利があることを確認しました。</Check> : null}
              {file ? <button type="button" className={consoleButtonClass("secondary", "sm")} disabled={!rights} onClick={uploadPhoto}>写真をアップロードする</button> : null}
            </div> : <p className="text-body text-muted">下書きを保存すると、写真を追加できます。</p>}
          </div>
          {saved?.en ? <details className="rounded-xl border border-line p-3">
            <summary className="cursor-pointer text-action-sm ">本人が確認した英語版</summary>
            <dl className="mt-3 space-y-2 text-meta">{FIELDS.map(([field, label]) => saved.en?.[field] ? <div key={field}><dt className="text-label ">{label}</dt><dd className="whitespace-pre-wrap break-words">{saved.en[field]}</dd></div> : null)}</dl>
          </details> : null}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={consoleButtonClass("primary", "sm")} disabled={!dirty || !name.trim()} onClick={() => void save()}>下書きを保存する</button>
            {saved ? <span className="text-meta text-muted">最終編集 {saved.updatedBy.kind === "ADMIN" ? "事務局" : "本人"}・{new Date(saved.updatedBy.at).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" })}</span> : null}
          </div>
        </fieldset>
        {canPublish ? <fieldset disabled={busy || requiresReload} className="space-y-2 rounded-xl border border-line p-3">
          <legend className="px-1 text-label ">現在の下書きを代理公開</legend>
          {!saved.pendingConsent ? methodSelect : null}
          {!saved.pendingConsent ? <>
            <Check checked={profileConsent} set={setProfileConsent}>この下書きの内容の公開に、本人が同意しました。</Check>
            <Check checked={photoConsent} set={setPhotoConsent}>この写真の掲載に、本人が同意しました。</Check>
          </> : <><p className="text-body">版 {saved.version} に対する本人同意を記録済み（{saved.pendingConsent.method === "ORAL" ? "口頭" : "書面"}）</p>
            <Check checked={verification} set={setVerification}>本人の同意がこの版の原稿と写真に対するものであることを確認しました。</Check></>}
          {!saved.pendingConsent
            ? <button type="button" className={consoleButtonClass("secondary", "sm")} disabled={!method || !profileConsent || !photoConsent} onClick={() => void update({ action: "recordConsent", method, expectedVersion: saved.version, profileConsent, photoConsent }, "この版に対する本人同意を記録しました。")}>本人の同意を記録する</button>
            : <button type="button" className={consoleButtonClass("primary", "sm")} disabled={!verification} onClick={() => void update({ action: "publish", expectedVersion: saved.version, profileConsent, photoConsent, verified: verification }, "プロフィールを公開しました。", true)}>確認して代理公開する</button>}
        </fieldset> : <p className="text-body text-muted">公開には、保存済みの日本語の紹介文と掲載できる写真が必要です。</p>}
      </> : null}
    </> : null}
    {feedback ? <p role={feedback.error ? "alert" : "status"} className={["text-body", (` ${feedback.error ? "text-danger" : "text-moss"}`)].filter(Boolean).join(" ")}>{feedback.text}</p> : null}
    {!busy && (requiresReload || !state) ? <button type="button" className={consoleButtonClass("secondary", "sm")} onClick={() => {
      if (!dirty || window.confirm("保存していない入力を破棄し、現在のプロフィールを読み込みますか？")) { setBusy(true); setReload((count) => count + 1); }
    }}>再読み込み</button> : null}
  </div>;
}
