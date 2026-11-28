"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { hostApiPath } from "@/lib/host/api-path";
import { FieldRow, INPUT, NARROW } from "./fields";
import { consoleButtonClass } from "./host-ui";

type PublicNameState = { publicDisplayName: string; publicDisplayNameEn: string | null; version: number; consentVersion: string };
const API = "/host/api/public-name";
const AUTH_MESSAGE = "権限を確認できません。もう一度ログインしてください。";

function parsePublicName(value: unknown): PublicNameState | null {
  if (typeof value !== "object" || value === null) return null;
  const wrapper = value as { publicName?: unknown; consentVersion?: unknown };
  const name = wrapper.publicName;
  if (typeof name !== "object" || name === null) return null;
  const row = name as Record<string, unknown>;
  return typeof row.publicDisplayName === "string"
    && (row.publicDisplayNameEn === null || typeof row.publicDisplayNameEn === "string")
    && Number.isSafeInteger(row.version) && (row.version as number) > 0 && typeof wrapper.consentVersion === "string"
    ? { publicDisplayName: row.publicDisplayName, publicDisplayNameEn: row.publicDisplayNameEn as string | null, version: row.version as number, consentVersion: wrapper.consentVersion }
    : null;
}

function sameName(a: Pick<PublicNameState, "publicDisplayName" | "publicDisplayNameEn">, b: Pick<PublicNameState, "publicDisplayName" | "publicDisplayNameEn">): boolean {
  return a.publicDisplayName === b.publicDisplayName && a.publicDisplayNameEn === b.publicDisplayNameEn;
}

export function HostPublicNameForm({ providerId }: { providerId: string }) {
  const id = useId();
  const router = useRouter();
  const api = hostApiPath(API, providerId);
  const [saved, setSaved] = useState<PublicNameState | null>(null);
  const [ja, setJa] = useState("");
  const [en, setEn] = useState("");
  const [consented, setConsented] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [message, setMessage] = useState("読み込み中です…");

  const read = async (replaceDraft: boolean, resolveUnknown = false) => {
    setBusy(true);
    try {
      const response = await fetch(api, { cache: "no-store", credentials: "same-origin" });
      if (response.status === 401 || response.status === 403) { setSaved(null); setJa(""); setEn(""); setMessage(AUTH_MESSAGE); return; }
      const value: unknown = await response.json().catch(() => null);
      if (!response.ok) { setMessage("掲載名を読み込めませんでした。時間をおいて再度お試しください。"); return; }
      const state = parsePublicName(value);
      if (!state) { setMessage("掲載名の保存状態を読み取れませんでした。再読込してください。"); return; }
      setSaved(state);
      if (replaceDraft) { setJa(state.publicDisplayName); setEn(state.publicDisplayNameEn ?? ""); setConsented(false); }
      if (resolveUnknown) {
        const intended = { publicDisplayName: ja.trim(), publicDisplayNameEn: en.trim() || null };
        if (sameName(state, intended)) { setJa(state.publicDisplayName); setEn(state.publicDisplayNameEn ?? ""); setUnknown(false); setConsented(false); setMessage("保存されていました。公開中の体験にも反映されています。"); }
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
      setSaved(state); setJa(state.publicDisplayName); setEn(state.publicDisplayNameEn ?? ""); setMessage("");
    }).catch((caught: unknown) => {
      if (active && !(caught instanceof DOMException && caught.name === "AbortError")) setMessage("掲載名を読み込めませんでした。再読込してください。");
    });
    return () => { active = false; controller.abort(); };
  }, [api]);

  const changed = saved !== null && (ja.trim() !== saved.publicDisplayName || (en.trim() || null) !== saved.publicDisplayNameEn);
  const valid = ja.trim().length > 0 && ja.trim().length <= 300 && en.trim().length <= 300 && !/[\u0000-\u001f\u007f]/.test(ja + en);
  const save = async () => {
    if (!saved || !changed || !valid || !consented || busy || unknown) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(api, { method: "PUT", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({
        publicDisplayName: ja.trim(), publicDisplayNameEn: en.trim() || null,
        expectedVersion: saved.version, consentVersion: saved.consentVersion, consentConfirmed: true,
      }) });
      const value: unknown = await response.json().catch(() => null);
      if (response.status === 401 || response.status === 403) { setSaved(null); setJa(""); setEn(""); setMessage(AUTH_MESSAGE); return; }
      if (response.status === 409) { setMessage("別の画面で掲載名が変わっていました。保存内容を読み直してから、もう一度確認してください。"); return; }
      if (response.status === 422 || response.status === 400) { setMessage("掲載名を保存できませんでした。文字数と入力内容を確認してください。"); return; }
      const state = response.ok ? parsePublicName(value) : null;
      if (!state) { setUnknown(true); setMessage("保存の結果を確認できません。再読込して現在の内容を確認してください。"); return; }
      setSaved(state); setJa(state.publicDisplayName); setEn(state.publicDisplayNameEn ?? ""); setConsented(false);
      setMessage("保存しました。公開中の体験ページと一覧にもすぐ反映されます。予約受付や販売者情報は変わりません。");
      router.refresh();
    } catch {
      setUnknown(true); setMessage("保存の結果を確認できません。再読込して現在の内容を確認してください。");
    } finally { setBusy(false); }
  };

  return <FieldRow label="掲載名" labelId={`${id}-label`}>
    <div className="space-y-2">
      {saved ? <>
        <label htmlFor={`${id}-ja`} className="sr-only">日本語の掲載名</label>
        <input id={`${id}-ja`} className={`${INPUT} ${NARROW}`} maxLength={300} disabled={busy || unknown} value={ja} onChange={(event) => setJa(event.target.value)} placeholder="日本語の掲載名" />
        <label htmlFor={`${id}-en`} className="sr-only">英語の掲載名（任意）</label>
        <input id={`${id}-en`} lang="en" className={`${INPUT} ${NARROW}`} maxLength={300} disabled={busy || unknown} value={en} onChange={(event) => setEn(event.target.value)} placeholder="英語の掲載名（任意）" />
        <p className="text-xs text-muted">日本語は日本語の体験ページ、英語名は英語ページに表示します。英語名を空にすると日本語名が使われます。</p>
        <p className="text-xs text-ink-soft">保存すると、公開中の体験ページと一覧にもすぐ反映されます。予約受付、販売条件、販売者の法的表示は変わりません。</p>
        <label className="flex min-h-11 items-start gap-2 rounded-xl bg-sand p-3 text-sm font-bold">
          <input className="mt-1" type="checkbox" disabled={busy || unknown || !changed || !valid} checked={consented} onChange={(event) => setConsented(event.target.checked)} />
          この掲載名を、旅行者向けの体験ページと一覧に公開することに同意します。
        </label>
        <div className="flex flex-wrap gap-2">
          {unknown
            ? <button type="button" className={consoleButtonClass("primary")} disabled={busy} onClick={() => void read(false, true)}>再読込して現在の内容を確認</button>
            : <button type="button" className={consoleButtonClass("primary")} disabled={busy || !changed || !valid || !consented} onClick={() => void save()}>{busy ? "保存中…" : "掲載名を保存"}</button>}
          {!unknown ? <button type="button" className={consoleButtonClass("secondary")} disabled={busy} onClick={() => void read(true)}>保存済みの掲載名に戻す</button> : null}
        </div>
      </> : <button type="button" className={consoleButtonClass("secondary")} disabled={busy} onClick={() => void read(true)}>掲載名を再読込</button>}
      {message ? <p role="status" className="text-sm font-bold">{message}</p> : null}
    </div>
  </FieldRow>;
}
