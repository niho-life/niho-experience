"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import type { HostSellerDisclosure, SellerKind } from "@niho-experience/experience-store";
import { PROVIDER_REQUIRED_MESSAGE, hostApiPath, isProviderRequired } from "@/lib/host/api-path";
import { HOST_LOGIN_PATH, withQuery } from "@/lib/host/routes";
import { hostActionClass } from "./host-ui";
import { HostIcon } from "./HostIcon";
import { HostLeaveDialog, useHostLeaveGuard } from "./HostLeaveGuard";
import { sellerLeaveMode } from "./HostSellerDisclosureLeave";
import { HostErrorMessage } from "./HostProviderRequired";
import { HostReload, HOST_RELOAD_SIGNED_OUT_TEXT } from "./HostReload";
import { HostSellerDisclosurePreview } from "./HostSellerDisclosurePreview";
import { HostNotice } from "./HostNotice";
import { firstSellerName, SELLER_FIRST_NOTE } from "./seller-disclosure-note";
import {
  beginSellerCommand,
  mergeSellerDraft,
  pendingSellerCommandAfter,
  sellerCommandOutcome,
  sellerConflictMessage,
  type PendingSellerCommand,
} from "./seller-disclosure-command";

type Load = { seller: HostSellerDisclosure; consentVersion: string; publishedHref?: string };
type ReadResult = { data: Load } | { message: string; unauthorized?: true; signedOut?: true };
type Draft = {
  sellerKind: SellerKind;
  sellerDisplayName: string;
  representativeName: string;
  publicAddress: string;
  publicPhone: string;
  publicEmail: string;
};
type Row = keyof Draft;
type TextField = Exclude<Row, "sellerKind">;

const KINDS = { PERSON: "個人", BUSINESS: "法人・事業者" } as const;
const FIELDS = {
  sellerDisplayName: { label: "販売者名", maxLength: 300, help: "旅行者に公開される販売者の名前です。" },
  representativeName: { label: "運営責任者", maxLength: 200, help: "法人・事業者の場合に載せる、責任者の氏名です。" },
  publicAddress: { label: "所在地", maxLength: 500, help: "旅行者からの連絡や書類を受け取れる住所を入れてください。" },
  publicPhone: { label: "電話番号", maxLength: 40, help: "旅行者がつながる番号を入れてください。" },
  publicEmail: { label: "メールアドレス", maxLength: 254, help: "旅行者からの問い合わせを受け取るアドレスです。" },
} as const;
const CONTACT_FIELDS = ["publicAddress", "publicPhone", "publicEmail"] as const;
const EMPTY: Draft = {
  sellerKind: "PERSON", sellerDisplayName: "", representativeName: "", publicAddress: "", publicPhone: "", publicEmail: "",
};
const READING = "読み込み中です…";
const LOAD_FAILED = "販売者表示を読み込めませんでした。時間をおいて再度お試しください。";
/** 401: the sign-in ended. 403: this account is not the owner's. Either way what was typed stays, and nothing was saved (#868). */
const SIGNED_OUT = "ログインの有効期限が切れました。入力は残しています。別のタブでログインし直してから、もう一度保存してください。";
const FORBIDDEN = "販売者表示は、このホストのオーナーだけが変えられます。入力は残しています。";
const FORBIDDEN_READ = "販売者表示は、このホストのオーナーだけが見られます。";
/** A 409 that was not a difference of versions (#868): the name cannot change now, or the screen no longer matches the state. */
const NAME_LOCKED = "販売者名は、いま変えられません（受付中の体験があるか、登録済みの名前です）。名前は元に戻しました。ほかの入力は残しています。もう一度保存してください。";
const STUCK = "保存できませんでした。表示の内容が、いまの状態と合わないためです。入力は残しています。もう一度保存しても同じときは、入力を捨てて、最新の内容を読み込んでください。";
const PICK_FIRST = "上の違いを、どちらにするか選んでから保存してください。";
const UNKNOWN = "通信が切れて、保存できたか確認できませんでした。同じ内容でもう一度送ってください。";
/** Said by the screen as it is: where this entry shows depends on whether the host has a public experience page yet. */
const SAVED_SHOWN = "保存しました。体験ページに反映されました";
const SAVED_WAITING = "保存しました。公開中の体験ができると、体験ページに載ります";
/** The one leaf button of the screen is the 保存 of the open row (or of the first-time form); the row actions are underlined words. */
const BUTTON = hostActionClass("primary", { extra: "disabled:opacity-50" });
const ROW_ACTION = hostActionClass("link", { small: true, extra: "shrink-0 whitespace-nowrap disabled:text-muted disabled:no-underline" });

function draftFor({ seller }: Load, listingName?: string | null): Draft {
  const { disclosure, sellerDisplayName } = seller;
  // The first entry starts from the name the host registered under (#891 7); it can be rewritten before saving.
  if (disclosure?.method !== "NATIVE") return { ...EMPTY, sellerDisplayName: firstSellerName({ registered: sellerDisplayName, listingName }) };
  return {
    sellerKind: disclosure.sellerKind,
    sellerDisplayName: disclosure.sellerDisplayName,
    representativeName: disclosure.representativeName ?? "",
    publicAddress: disclosure.publicAddress ?? "",
    publicPhone: disclosure.publicPhone ?? "",
    publicEmail: disclosure.publicEmail ?? "",
  };
}

async function readSeller(api: string, signal?: AbortSignal): Promise<ReadResult> {
  try {
    const response = await fetch(api, { cache: "no-store", signal });
    // Nothing has been typed when a read fails: no word about kept input.
    if (response.status === 401) return { message: HOST_RELOAD_SIGNED_OUT_TEXT, unauthorized: true, signedOut: true };
    if (response.status === 403) return { message: FORBIDDEN_READ, unauthorized: true };
    if (response.ok) return { data: await response.json() as Load };
    const body: unknown = await response.json().catch(() => null);
    return { message: isProviderRequired(response.status, body) ? PROVIDER_REQUIRED_MESSAGE : LOAD_FAILED };
  } catch {
    return { message: LOAD_FAILED };
  }
}

function SellerKindCards({ value, disabled, onChange }: {
  value: SellerKind;
  disabled: boolean;
  onChange: (value: SellerKind) => void;
}) {
  return <fieldset aria-label="販売者の種類" disabled={disabled} className="grid min-w-0 grid-cols-2 gap-3">
    {(["PERSON", "BUSINESS"] as const).map((kind) => <label key={kind} className="relative min-w-0">
      <input type="radio" name="sellerKind" value={kind} checked={value === kind} onChange={() => onChange(kind)} className="peer sr-only" />
      <span className="flex h-full cursor-pointer flex-col items-start gap-2 rounded-xl border border-line-strong p-3 text-label text-ink peer-checked:border-ink peer-checked:bg-sand peer-checked:ring-1 peer-checked:ring-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-moss peer-disabled:cursor-default peer-disabled:opacity-70">
        <HostIcon name={kind === "PERSON" ? "members" : "providers"} outline className="size-6" />
        <span>{KINDS[kind]}</span>
        <span className="text-caption text-muted">{kind === "PERSON" ? "個人の名前で売る" : "会社・屋号で売る"}</span>
      </span>
    </label>)}
  </fieldset>;
}

function SellerField({ name, value, invalid, disabled, onChange }: {
  name: TextField;
  value: string;
  invalid: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { label, maxLength } = FIELDS[name];
  const errorId = `seller-${name}-error`;
  const input = {
    name, value, maxLength, disabled, required: true, "aria-invalid": invalid || undefined, "aria-describedby": invalid ? errorId : undefined,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.target.value),
    className: "block min-h-11 w-full min-w-0 bg-transparent text-body text-ink outline-none",
  };
  return <label className={`block rounded-xl border px-3.5 pt-2 pb-0.5 focus-within:ring-1 ${invalid ? "border-danger ring-1 ring-danger" : "border-line-strong focus-within:border-ink focus-within:ring-ink"} ${disabled ? "bg-sand" : "bg-canvas"}`}>
    <span className="block text-caption text-muted">{label}</span>
    {name === "publicAddress"
      ? <textarea {...input} rows={3} className={`${input.className} resize-y py-2`} />
      : <input {...input} type={name === "publicEmail" ? "email" : name === "publicPhone" ? "tel" : "text"} />}
    {invalid ? <span id={errorId} className="block pb-1.5 text-meta text-danger">{label}を入力してください。</span> : null}
  </label>;
}

function SellerNameLock({ registered }: { registered: boolean }) {
  return <p className="mt-2 flex items-start gap-1.5 text-meta text-muted">
    <HostIcon name="lock" outline className="mt-0.5 size-4" />
    {registered ? "販売者として登録済みの名前です。変えるときはNIHOへご連絡ください。" : "受付中の体験があるため、受付をやめるまで変えられません。"}
  </p>;
}

/** Every read and save is scoped to the host the owner selected (#709). */
export function HostSellerDisclosureForm({ providerId = null, intro, listingName = null }: {
  providerId?: string | null;
  /** The one sentence that says the entry is published as written; kept beside 「ページを見る」. */
  intro?: ReactNode;
  /** The name the host registered under: the first entry's seller name starts as it (#891 7). */
  listingName?: string | null;
}) {
  const api = hostApiPath("/host/api/seller", providerId);
  const [loaded, setLoaded] = useState<Load | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editing, setEditing] = useState<Row | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingSellerCommand | null>(null);
  const [message, setMessage] = useState(READING);
  /** After a 409 that was a difference of versions: the fields both the person and another change set to different values, and the latest the choice is against. */
  const [conflicts, setConflicts] = useState<Row[]>([]);
  const [theirs, setTheirs] = useState<Draft | null>(null);
  /** A first entry whose 409 found one registered meanwhile: the single form stays, with what was typed (the rows would hide it). */
  const [firstKept, setFirstKept] = useState(false);
  /** A 409 with no new version: saving again would not help; 入力を捨てて最新を読み込む is the way on. */
  const [stuck, setStuck] = useState(false);
  /** The message is "the sign-in ended": it comes with a way to sign in again that keeps this page (and what was typed) open. */
  const [signedOut, setSignedOut] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  /** 読み直す: the read is made again when this changes (#868). */
  const [reloads, setReloads] = useState(0);
  const pendingRef = useRef<PendingSellerCommand | null>(null);
  const requestInFlight = useRef(false);
  const editButton = useRef<HTMLButtonElement | null>(null);

  // Read from a ref where the read's effect applies a result: the effect must not depend on a prop that changes nothing it reads (the page keys this form by provider).
  const listingNameRef = useRef(listingName);
  const apply = (value: Load) => {
    setLoaded(value);
    setDraft(draftFor(value, listingNameRef.current));
    setEditing(null);
    setAttempted(false);
    setConflicts([]);
    setTheirs(null);
    setFirstKept(false);
    setStuck(false);
  };
  const remember = (command: PendingSellerCommand | null) => {
    pendingRef.current = command;
    setPending(command);
  };
  const clearView = (text: string) => {
    remember(null);
    setLoaded(null);
    setDraft(EMPTY);
    setEditing(null);
    setConflicts([]);
    setTheirs(null);
    setFirstKept(false);
    setStuck(false);
    setSavedNotice(false);
    setSignedOut(false);
    setMessage(text);
  };

  useEffect(() => {
    // `reloads` is a dependency on purpose: 読み直す reads again.
    const controller = new AbortController();
    void readSeller(api, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if ("data" in result) {
        apply(result.data);
        setMessage("");
      } else {
        setSignedOut(result.signedOut === true);
        setMessage(result.message);
      }
    });
    return () => controller.abort();
  }, [api, reloads]);

  useEffect(() => {
    if (!savedNotice) return;
    const timeout = window.setTimeout(() => setSavedNotice(false), 4000);
    return () => window.clearTimeout(timeout);
  }, [savedNotice]);

  useEffect(() => {
    if (editing !== null || busy) return;
    editButton.current?.focus();
    editButton.current = null;
  }, [editing, busy]);

  const runSave = async (command: PendingSellerCommand) => {
    if (!loaded || requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setMessage("");
    setSignedOut(false);
    setSavedNotice(false);
    try {
      const response = await fetch(api, { method: "PUT", headers: { "content-type": "application/json" }, body: command.serializedBody });
      const value: unknown = await response.json().catch(() => null);
      if (isProviderRequired(response.status, value)) return clearView(PROVIDER_REQUIRED_MESSAGE);

      const outcome = sellerCommandOutcome(response.status, value);
      remember(pendingSellerCommandAfter(command, outcome));
      if (outcome.kind === "AUTH_REJECTED") {
        // Nothing was saved and what was typed stays: the person signs in again in another tab and presses 保存 once more (#868).
        setSignedOut(response.status === 401);
        setMessage(response.status === 401 ? SIGNED_OUT : FORBIDDEN);
        return;
      }
      if (outcome.kind === "CONFIRMED") {
        apply({ ...loaded, seller: { ...loaded.seller, disclosure: outcome.disclosure } });
        setSavedNotice(true);
        if (loaded.seller.disclosure?.method !== "NATIVE") {
          // An item's seller page can become available when its first disclosure is saved.
          const result = await readSeller(api);
          if ("data" in result) apply(result.data);
          else if (result.unauthorized) { setSignedOut(result.signedOut === true); setMessage(result.message); }
        }
      } else if (outcome.kind === "REJECTED") {
        if (response.status === 409) {
          // Not every 409 is a difference of versions (the name cannot change now, a command was superseded): read the latest and see which it was.
          const sentVersion = loaded.seller.disclosure?.version ?? null;
          const result = await readSeller(api);
          if (!("data" in result)) {
            setSignedOut(result.signedOut === true);
            setMessage(result.message);
          } else {
            const latest = result.data;
            const base = draftFor(loaded, listingName);
            const latestDraft = draftFor(latest, listingName);
            const nameLocked = latest.seller.nameEditable !== true;
            if ((latest.seller.disclosure?.version ?? null) !== sentVersion) {
              // Another change was saved first: the latest is what the next save is against; what was typed is laid over it field by field.
              const merged = mergeSellerDraft<Draft>(base, draft, latestDraft);
              // The name cannot be changed while it is locked: it is the latest, whatever was typed.
              if (nameLocked) merged.draft.sellerDisplayName = latestDraft.sellerDisplayName;
              const open = merged.conflicts.filter((key) => !(nameLocked && key === "sellerDisplayName"));
              const labelOf = (key: Row) => (key === "sellerKind" ? "販売者の種類" : FIELDS[key].label);
              const first = loaded.seller.disclosure?.method !== "NATIVE";
              setLoaded(latest);
              setDraft(merged.draft);
              setConflicts(open);
              setTheirs(latestDraft);
              setStuck(false);
              if (first) setFirstKept(true);
              setAttempted(false);
              setMessage(sellerConflictMessage({ first, changedByOthers: merged.changedByOthers.map(labelOf), conflicts: open.map(labelOf) }));
            } else if (draft.sellerDisplayName !== base.sellerDisplayName && nameLocked) {
              setLoaded(latest);
              setDraft({ ...draft, sellerDisplayName: latestDraft.sellerDisplayName });
              setMessage(NAME_LOCKED);
            } else {
              setLoaded(latest);
              setStuck(true);
              setMessage(STUCK);
            }
          }
        } else {
          setMessage("入力内容を確認してください。");
        }
      }
    } catch {
      // The command remains pinned to the same wire body until the server confirms its result.
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  };

  // Typed and not yet saved, a save in flight, or a save whose result is unknown: leaving asks first (#789, #844).
  const dirty = loaded !== null && (Object.keys(draft) as Row[]).some((key) => draft[key] !== draftFor(loaded, listingName)[key]);
  const leaveMode = sellerLeaveMode({ busy, pending: pending !== null, dirty });
  const leaveGuard = useHostLeaveGuard(leaveMode);
  const leaveDialog = leaveGuard.asking && leaveMode
    ? <HostLeaveDialog mode={leaveMode} requestKey={leaveGuard.requestKey} onStay={leaveGuard.stay} onLeave={leaveGuard.leave} onDiscard={leaveMode === "unknown" ? () => remember(null) : undefined} />
    : null;

  const signIn = signedOut
    ? <a href={withQuery(HOST_LOGIN_PATH, { reauth: "1" })} target="_blank" rel="noopener noreferrer" className={`${ROW_ACTION} ml-2`}>ログインし直す（新しいタブ）</a>
    : null;
  const reload = () => { setMessage(READING); setSignedOut(false); setReloads((count) => count + 1); };
  const reading = message === READING;
  if (!loaded) {
    // A failed read has a way on: 読み直す, ログインし直す once the sign-in ended; the owner-only and no-host words stand alone.
    const failed = !reading && message !== PROVIDER_REQUIRED_MESSAGE && !(message === FORBIDDEN_READ);
    return <div className="mt-6">{intro}<div className="mt-4">{failed
      ? <HostReload signedOut={signedOut} onReload={reload}>{message}</HostReload>
      : <p role="status" className="text-meta text-muted"><HostErrorMessage text={message} /></p>}</div></div>;
  }

  const first = loaded.seller.disclosure?.method !== "NATIVE" || firstKept;
  const registeredName = loaded.seller.nameEditable === undefined;
  const nameEditable = loaded.seller.nameEditable === true;
  const locked = busy || pending !== null;
  const saved = draftFor(loaded, listingName);
  const requiredFields: TextField[] = [
    ...(nameEditable ? ["sellerDisplayName" as const] : []),
    ...(draft.sellerKind === "BUSINESS" ? ["representativeName" as const] : []),
    ...CONTACT_FIELDS,
  ];
  const missing = requiredFields.filter((field) => !draft[field].trim());

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if ((!first && !editing) || requestInFlight.current || pendingRef.current) return;
    if (conflicts.length > 0) { setMessage(PICK_FIRST); return; }
    setAttempted(true);
    if (missing.length > 0) {
      event.currentTarget.querySelector<HTMLElement>(`[name="${missing[0]}"]`)?.focus();
      return;
    }
    const started = beginSellerCommand(pendingRef.current, {
      expectedVersion: loaded.seller.disclosure?.version ?? null,
      disclosure: {
        ...draft,
        method: "NATIVE",
        sellerDisplayName: registeredName ? loaded.seller.sellerDisplayName : draft.sellerDisplayName,
        representativeName: draft.sellerKind === "BUSINESS" ? draft.representativeName : null,
        consentVersion: loaded.consentVersion,
        accepted: true,
      },
    }, () => crypto.randomUUID());
    remember(started.command);
    void runSave(started.command);
  };
  const selectRow = (row: Row | null, button: HTMLButtonElement) => {
    editButton.current = button;
    setDraft(saved);
    setAttempted(false);
    setMessage("");
    if (row === null) { setConflicts([]); setTheirs(null); }
    setEditing(row);
  };

  const resolve = (name: Row, use: "theirs" | "mine") => {
    if (use === "theirs" && theirs) setDraft((current) => ({ ...current, [name]: theirs[name] }));
    setConflicts((current) => current.filter((key) => key !== name));
  };
  /** A field both the person and someone else changed: the value now in force beside what was typed, and the choice. */
  const conflictNote = (name: Row) => {
    if (!conflicts.includes(name) || !theirs) return null;
    const label = name === "sellerKind" ? "販売者の種類" : FIELDS[name].label;
    const now = name === "sellerKind" ? KINDS[theirs.sellerKind] : theirs[name];
    return <div role="group" aria-label={`${label}の違い`} className="mt-2 rounded-xl bg-warn-pale p-3 text-meta text-warn">
      <p>別の人も変えました。いまの値：<span className="whitespace-pre-line text-ink [overflow-wrap:anywhere]">{now}</span></p>
      <div className="mt-1 flex flex-wrap gap-x-5">
        <button type="button" className={ROW_ACTION} onClick={() => resolve(name, "theirs")}>いまの値にする</button>
        <button type="button" className={ROW_ACTION} onClick={() => resolve(name, "mine")}>自分の入力のままにする</button>
      </div>
    </div>;
  };
  const typedInto = (name: Row) => setConflicts((current) => current.filter((key) => key !== name));
  const field = (name: TextField, readOnly = false) => <>
    <SellerField name={name} value={draft[name]} disabled={locked || readOnly} invalid={attempted && missing.includes(name)} onChange={(value) => { typedInto(name); setDraft({ ...draft, [name]: value }); }} />
    {conflictNote(name)}
  </>;
  const kinds = <>
    <SellerKindCards value={draft.sellerKind} disabled={locked} onChange={(sellerKind) => { typedInto("sellerKind"); setDraft({ ...draft, sellerKind }); }} />
    {conflictNote("sellerKind")}
  </>;
  const unknown = pending && !busy ? <p role="alert" className="rounded-xl bg-warn-pale p-3 text-meta text-warn">{UNKNOWN}</p> : null;
  const actions = <div className="mt-4">
    {pending && !busy ? (
      <button type="button" className={BUTTON} onClick={() => void runSave(pending)}>もう一度送る</button>
    ) : <button type="submit" className={`${BUTTON} ${first ? "w-full" : ""}`} disabled={locked}>
      {busy ? "保存しています…" : first ? "保存して公開する" : "保存"}
    </button>}
  </div>;
  const rows: Row[] = ["sellerKind", "sellerDisplayName", ...(saved.sellerKind === "BUSINESS" ? ["representativeName" as const] : []), ...CONTACT_FIELDS];

  return <div className="relative mt-2 grid gap-y-4">
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
      <div className="min-w-0 flex-1 basis-80">{intro}</div>
      <HostSellerDisclosurePreview
        seller={{ ...draft, representativeName: draft.sellerKind === "BUSINESS" ? draft.representativeName : null }}
        publishedHref={loaded.publishedHref}
      />
    </div>
    <form noValidate onSubmit={save} className="min-w-0">
      {first ? <div className="grid gap-3">
        <HostNotice tone="quiet">
          <span className="block text-label">{SELLER_FIRST_NOTE.title}</span>
          <ul className="mt-1 list-disc space-y-1 pl-5" data-seller-first-note>
            {SELLER_FIRST_NOTE.lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </HostNotice>
        <p className="text-label">販売者の種類</p>
        {kinds}
        <div className="mt-2">
          {field("sellerDisplayName", !nameEditable)}
          {!nameEditable ? <SellerNameLock registered={registeredName} /> : null}
        </div>
        {draft.sellerKind === "BUSINESS" ? field("representativeName") : null}
        {CONTACT_FIELDS.map((name) => <div key={name}>{field(name)}</div>)}
        {unknown}
        {actions}
      </div> : <div className="divide-y divide-line border-y border-line">
        {rows.map((row) => {
          const open = editing === row;
          const canEdit = row !== "sellerDisplayName" || nameEditable;
          const label = row === "sellerKind" ? "販売者の種類" : FIELDS[row].label;
          const value = row === "sellerKind" ? KINDS[saved.sellerKind] : saved[row];
          return <section key={row} aria-label={label} className="py-6 sm:py-7">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-label">{label}</h2>
                {!open ? <p className="mt-1 whitespace-pre-line text-meta text-ink [overflow-wrap:anywhere]">{value}</p> : null}
                {!canEdit ? <SellerNameLock registered={registeredName} /> : null}
              </div>
              {canEdit ? <button type="button" aria-label={open ? `${label}の編集をキャンセル` : `${label}を編集`} aria-expanded={open} disabled={locked || (editing !== null && !open)} className={`${ROW_ACTION} -my-2`} onClick={(event) => selectRow(open ? null : row, event.currentTarget)}>{open ? "キャンセル" : "編集"}</button> : null}
            </div>
            {open ? <div className="mt-3">
              {unknown ? <div className="mb-3">{unknown}</div> : null}
              {row === "sellerKind" ? <>
                {kinds}
                {draft.sellerKind === "BUSINESS" && !saved.representativeName ? <div className="mt-3">{field("representativeName")}</div> : null}
              </> : <>
                <p className="mb-3 text-meta text-muted">{FIELDS[row].help}</p>
                {field(row)}
              </>}
              {actions}
            </div> : null}
          </section>;
        })}
      </div>}
      {missing.length > 0 && attempted ? <p role="alert" className="mt-3 text-meta text-danger">入力されていない項目があります：{missing.map((name) => FIELDS[name].label).join("、")}。</p> : null}
      {message ? <p role="status" className="mt-3 text-meta text-warn"><HostErrorMessage text={message} />{signIn}</p> : null}
      {stuck ? <p className="mt-2"><button type="button" className={ROW_ACTION} onClick={() => { if (loaded) { apply(loaded); setMessage(""); } }}>入力を捨てて、最新の内容を読み込む</button></p> : null}
    </form>
    <p className="text-meta text-muted">公開中の体験がないときは、この表記もどこにも表示されません。</p>
    {leaveDialog}
    <div role="status" className={savedNotice ? "fixed inset-x-4 bottom-24 z-20 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-xl bg-ink px-4 py-3 text-meta text-white shadow-lg md:bottom-8" : "sr-only"}>
      {savedNotice ? <><HostIcon name="check" outline className="size-4" />{loaded.publishedHref ? SAVED_SHOWN : SAVED_WAITING}</> : null}
    </div>
  </div>;
}
