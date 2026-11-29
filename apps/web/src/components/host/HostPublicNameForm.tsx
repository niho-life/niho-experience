"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { hostApiPath } from "@/lib/host/api-path";
import { FieldRow, INPUT, NARROW, SELECT } from "./fields";
import { consoleButtonClass } from "./host-ui";

type ProviderKind = "PERSON" | "BUSINESS";
type PublicNameFields = { publicDisplayName: string | null; publicDisplayNameEn: string | null; providerKind: ProviderKind | null };
type PublicNameState = PublicNameFields & { version: number; consentVersion: string };
const EMPTY_FIELDS: PublicNameFields = { publicDisplayName: null, publicDisplayNameEn: null, providerKind: null };
const API = "/host/api/public-name";
const AUTH_MESSAGE = "権限を確認できません。もう一度ログインしてください。";

function parsePublicName(value: unknown): PublicNameState | null {
  if (typeof value !== "object" || value === null) return null;
  const wrapper = value as { publicName?: unknown; consentVersion?: unknown };
  const name = wrapper.publicName;
  if (typeof name !== "object" || name === null) return null;
  const { publicDisplayName, publicDisplayNameEn, providerKind, version } = name as Record<string, unknown>;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0 || typeof wrapper.consentVersion !== "string") return null;
  if (version === 0 && publicDisplayName === null && publicDisplayNameEn === null && providerKind === null) {
    return { ...EMPTY_FIELDS, version, consentVersion: wrapper.consentVersion };
  }
  if (version > 0 && typeof publicDisplayName === "string" && (publicDisplayNameEn === null || typeof publicDisplayNameEn === "string")
    && (providerKind === undefined || providerKind === null || providerKind === "PERSON" || providerKind === "BUSINESS")) {
    return { publicDisplayName, publicDisplayNameEn, providerKind: providerKind ?? null, version, consentVersion: wrapper.consentVersion };
  }
  return null;
}

function sameProfile(a: PublicNameFields, b: PublicNameFields): boolean {
  return a.publicDisplayName === b.publicDisplayName && a.publicDisplayNameEn === b.publicDisplayNameEn && a.providerKind === b.providerKind;
}

export function HostPublicNameForm({ providerId }: { providerId: string }) {
  const id = useId();
  const router = useRouter();
  const api = hostApiPath(API, providerId);
  const [saved, setSaved] = useState<PublicNameState | null>(null);
  const [draft, setDraft] = useState(EMPTY_FIELDS);
  const ja = draft.publicDisplayName ?? "";
  const en = draft.publicDisplayNameEn ?? "";
  const intended = { publicDisplayName: ja.trim() || null, publicDisplayNameEn: en.trim() || null, providerKind: draft.providerKind };
  const [consented, setConsented] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [message, setMessage] = useState("読み込み中です…");

  const read = async (replaceDraft: boolean, resolveUnknown = false) => {
    setBusy(true);
    try {
      const response = await fetch(api, { cache: "no-store", credentials: "same-origin" });
      if (response.status === 401 || response.status === 403) { setSaved(null); setDraft(EMPTY_FIELDS); setMessage(AUTH_MESSAGE); return; }
      const value: unknown = await response.json().catch(() => null);
      if (!response.ok) { setMessage("掲載名を読み込めませんでした。時間をおいて再度お試しください。"); return; }
      const state = parsePublicName(value);
      if (!state) { setMessage("掲載名の保存状態を読み取れませんでした。再読込してください。"); return; }
      setSaved(state);
      if (replaceDraft) { setDraft(state); setConsented(false); }
      if (resolveUnknown) {
        if (sameProfile(state, intended)) {
          setDraft(state); setUnknown(false); setConsented(false); setMessage("保存されていました。公開中の体験にも反映されています。");
          router.refresh();
        }
        else { setUnknown(false); setMessage("入力内容は保存されていませんでした。入力はそのまま残しています。現在の掲載名を確認してから、もう一度保存してください。"); }
      } else if (replaceDraft) setMessage("保存されている掲載名を読み込みました。");
      else setMessage("保存されている掲載名を読み直しました。入力はそのまま残しています。");
    } catch {
      setMessage("掲載名を読み込めませんでした。通信状態を確認して再度お試しください。");
    } finally { setBusy(false); }
  };

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void fetch(api, { cache: "no-store", credentials: "same-origin", signal: controller.signal }).then(async (response) => {
      if (!active) return;
      if (response.status === 401 || response.status === 403) { setMessage(AUTH_MESSAGE); return; }
      const value: unknown = await response.json().catch(() => null);
      const state = response.ok ? parsePublicName(value) : null;
      if (!state) { setMessage("掲載名を読み込めませんでした。再読込してください。"); return; }
      setSaved(state); setDraft(state); setMessage("");
    }).catch((caught: unknown) => {
      if (active && !(caught instanceof DOMException && caught.name === "AbortError")) setMessage("掲載名を読み込めませんでした。再読込してください。");
    });
    return () => { active = false; controller.abort(); };
  }, [api]);

  const changed = saved !== null && !sameProfile(saved, intended);
  const valid = draft.providerKind !== null && ja.trim().length > 0 && ja.trim().length <= 300 && en.trim().length <= 300 && !/[\u0000-\u001f\u007f]/.test(ja + en);
  const save = async () => {
    if (!saved || !changed || !valid || !consented || busy || unknown) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(api, { method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({
        ...intended,
        expectedVersion: saved.version, consentVersion: saved.consentVersion, consentConfirmed: true,
      }) });
      const value: unknown = await response.json().catch(() => null);
      if (response.status === 401 || response.status === 403) { setSaved(null); setDraft(EMPTY_FIELDS); setMessage(AUTH_MESSAGE); return; }
      if (response.status === 409) { setMessage("別の画面で掲載名が変わっていました。保存内容を読み直してから、もう一度確認してください。"); return; }
      if (response.status === 422 || response.status === 400) { setMessage("掲載名を保存できませんでした。文字数と入力内容を確認してください。"); return; }
      const state = response.ok ? parsePublicName(value) : null;
      if (!state) { setUnknown(true); setMessage("保存の結果を確認できません。再読込して現在の内容を確認してください。"); return; }
      setSaved(state); setDraft(state); setConsented(false);
      setMessage("保存しました。公開中の体験ページと一覧にもすぐ反映されます。");
      router.refresh();
    } catch {
      setUnknown(true); setMessage("保存の結果を確認できません。再読込して現在の内容を確認してください。");
    } finally { setBusy(false); }
  };

  return <FieldRow label="掲載名" labelId={`${id}-label`}>
    <div className="space-y-2">
      {saved ? <>
        <label htmlFor={`${id}-ja`} className="sr-only">日本語の掲載名</label>
        <input id={`${id}-ja`} className={`${INPUT} ${NARROW}`} maxLength={300} disabled={busy || unknown} value={ja} onChange={(event) => setDraft({ ...draft, publicDisplayName: event.target.value })} placeholder="日本語の掲載名" />
        <label htmlFor={`${id}-en`} className="sr-only">英語の掲載名（任意）</label>
        <input id={`${id}-en`} lang="en" className={`${INPUT} ${NARROW}`} maxLength={300} disabled={busy || unknown} value={en} onChange={(event) => setDraft({ ...draft, publicDisplayNameEn: event.target.value })} placeholder="英語の掲載名（任意）" />
        <p className="text-xs text-muted">日本語は日本語の体験ページ、英語名は英語ページに表示します。英語名を空にすると日本語名が使われます。</p>
        <label htmlFor={`${id}-kind`} className="block text-sm font-bold">種別</label>
        <select id={`${id}-kind`} className={SELECT} disabled={busy || unknown} value={draft.providerKind ?? ""}
          onChange={(event) => setDraft({ ...draft, providerKind: event.target.value === "PERSON" ? "PERSON" : "BUSINESS" })}>
          <option value="" disabled>種別を選ぶ</option>
          <option value="PERSON">個人</option>
          <option value="BUSINESS">会社・お店・団体</option>
        </select>
        <label className="flex min-h-11 items-start gap-2 rounded-xl bg-sand p-3 text-sm font-bold">
          <input className="mt-1" type="checkbox" disabled={busy || unknown || !changed || !valid} checked={consented} onChange={(event) => setConsented(event.target.checked)} />
          この掲載名と種別を、旅行者向けの体験ページと一覧に公開することに同意します。
        </label>
        <div className="flex flex-wrap gap-2">
          {unknown
            ? <button type="button" className={consoleButtonClass("primary")} disabled={busy} onClick={() => void read(false, true)}>再読込して現在の内容を確認</button>
            : <button type="button" className={consoleButtonClass("primary")} disabled={busy || !changed || !valid || !consented} onClick={() => void save()}>{busy ? "保存中…" : "掲載名と種別を保存"}</button>}
          {!unknown ? <button type="button" className={consoleButtonClass("secondary")} disabled={busy} onClick={() => void read(true)}>保存済みの掲載名に戻す</button> : null}
        </div>
      </> : <button type="button" className={consoleButtonClass("secondary")} disabled={busy} onClick={() => void read(true)}>掲載名を再読込</button>}
      {message ? <p role="status" className="text-sm font-bold">{message}</p> : null}
    </div>
  </FieldRow>;
}
