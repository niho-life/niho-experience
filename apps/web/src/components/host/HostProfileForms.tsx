"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { HostErrorMessage } from "./HostProviderRequired";
import { HostIcon } from "./HostIcon";
import { HostContactLink } from "./HostContactLink";
import { HostProfileDialog, PROFILE_BUTTON } from "./HostProfileDialog";
import type { SaveResult } from "./host-profile-api";
import type { Translation } from "./host-profile-api";
import { needsEnglish, normalizeProfileText, offersRetranslate, publicNameIssue, remainingLabel, reservedNameIssue, type ProviderKind } from "./host-profile-model";

/** Runs a dialog's save: one request at a time, an error line, and a GET-only "check again" after an unknown result. */
export function useDialogRun(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  /** The message ends with the way to ask NIHO (a name only NIHO may give, #911). */
  const [contact, setContact] = useState(false);
  const show = (text: string | null, withContact = false) => { setMessage(text); setContact(withContact); };
  const [recheck, setRecheck] = useState<{ run: () => Promise<SaveResult> } | null>(null);
  const running = useRef(false);
  const run = async (task: () => Promise<SaveResult> | SaveResult) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    show(null);
    setRecheck(null);
    try {
      const result = await task();
      if (result.kind === "saved") onDone();
      else if (result.kind === "error") { show(result.message, result.contact === true); setRecheck(result.recheck ? { run: result.recheck } : null); }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, message, contact, setMessage: show, canRecheck: recheck !== null, run, check: () => { if (recheck) void run(recheck.run); } };
}

export function DialogMessage({ message, contact = false }: { message: string | null; contact?: boolean }) {
  return message ? <p role="alert" className="mt-3 text-meta text-danger"><HostErrorMessage text={message} />{contact ? <span className="ml-2 inline-block"><HostContactLink /></span> : null}</p> : null;
}

/** A field with its name inside the top edge (the seller form's look). */
export function FloatingField({ label, value, onChange, multiline = false, maxLength, placeholder, lang, rows = 5 }: {
  label: string; value: string; onChange: (value: string) => void; multiline?: boolean; maxLength?: number; placeholder?: string; lang?: string; rows?: number;
}) {
  const common = {
    value, lang, placeholder, onChange: (event: { target: { value: string } }) => onChange(event.target.value),
    className: "block w-full rounded-xl bg-transparent px-3.5 pt-6 pb-2.5 text-body text-ink outline-none placeholder:text-muted/70",
  };
  return <label className="relative mt-4 block rounded-xl border border-line-strong bg-canvas focus-within:border-ink focus-within:ring-1 focus-within:ring-ink">
    <span className="absolute left-3.5 top-2 text-caption text-muted">{label}</span>
    {multiline ? <textarea {...common} rows={rows} maxLength={maxLength ? maxLength * 2 : undefined} className={`${common.className} resize-none`} /> : <input {...common} type="text" maxLength={maxLength ? maxLength * 2 : undefined} />}
  </label>;
}

function Count({ text, limit }: { text: string; limit: number }) {
  const count = remainingLabel(text, limit);
  return <span className={count.over ? "text-danger" : ""}>{count.text}</span>;
}

export function SaveFooter({ run, formId, label = "保存", disabled = false }: { run: ReturnType<typeof useDialogRun>; formId?: string; label?: string; disabled?: boolean }) {
  if (run.canRecheck) return <button type="button" disabled={run.busy} onClick={run.check} className={PROFILE_BUTTON}>もう一度確認する</button>;
  return <button type="submit" form={formId} disabled={run.busy || disabled} className={PROFILE_BUTTON}>{label}</button>;
}

export type TextSpec = {
  title: string;
  help: string;
  jaLabel: string;
  multiline?: boolean;
  jaMax: number;
  enMax?: number;
  /** "auto": the English field is shown, and an empty one is made at save time when `translate` is given. "none": Japanese only. */
  english: "auto" | "none";
  required?: boolean;
  initialJa: string;
  initialEn: string;
  validate?: (ja: string, en: string) => string | null;
  /** Absent when English translation cannot be used (#912): nothing is translated at save time, and 英語を作り直す is not shown. */
  translate?: (ja: string) => Promise<Translation>;
  save: (input: { ja: string; en: string; englishMade: boolean; englishFailed: boolean }) => Promise<SaveResult> | SaveResult;
};

/** One text (and its English) in a dialog: the host's introduction, or the member's name, title or introduction. */
export function HostProfileTextDialog({ spec, onClose, onSaved }: { spec: TextSpec; onClose: () => void; onSaved?: () => void }) {
  const formId = useId();
  const [ja, setJa] = useState(spec.initialJa);
  const [en, setEn] = useState(spec.initialEn);
  const [baseJa, setBaseJa] = useState(spec.initialJa);
  const [phase, setPhase] = useState<"idle" | "translating">("idle");
  const [retransError, setRetransError] = useState<string | null>(null);
  const run = useDialogRun(onSaved ?? onClose);
  const auto = spec.english === "auto";
  const enMax = spec.enMax ?? spec.jaMax;
  const busy = run.busy || phase === "translating";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const issue = spec.required && !normalizeProfileText(ja) ? "入力してください。"
      : [...normalizeProfileText(ja)].length > spec.jaMax ? `${spec.jaMax}文字以内にしてください。`
        : auto && [...normalizeProfileText(en)].length > enMax ? `英語は${enMax}文字以内にしてください。`
          : spec.validate?.(ja, en) ?? null;
    if (issue) { run.setMessage(issue); return; }
    void run.run(async () => {
      let finalEn = en;
      let englishMade = false;
      let englishFailed = false;
      if (auto && spec.translate && needsEnglish(ja, en)) {
        setPhase("translating");
        const translated = await spec.translate(ja);
        setPhase("idle");
        if (translated.kind === "auth") return { kind: "auth" };
        if (translated.kind === "ok") { finalEn = translated.text; englishMade = true; setEn(finalEn); }
        else englishFailed = true;
      }
      return spec.save({ ja, en: finalEn, englishMade, englishFailed });
    });
  };
  const retranslate = async () => {
    if (!spec.translate || busy) return;
    setRetransError(null);
    setPhase("translating");
    const translated = await spec.translate(ja);
    setPhase("idle");
    if (translated.kind === "ok") { setEn(translated.text); setBaseJa(ja); }
    else if (translated.kind === "failed") setRetransError("英語を作り直せませんでした。いまの英語はそのままです。");
  };
  // 英訳が使えない設定では、`spec.translate` が渡されない（#912）。作り直す操作も、「自動で作ります」の案内も出さず、英語は自分で書く。
  const canTranslate = spec.translate !== undefined;
  const showRetranslate = auto && offersRetranslate({ canTranslate, ja, en, baseJa });

  const dirty = ja !== spec.initialJa || en !== spec.initialEn;
  return <HostProfileDialog title={spec.title} busy={busy} dirty={dirty} onClose={onClose} footer={<SaveFooter run={{ ...run, busy }} formId={formId} label={phase === "translating" ? "英語を作っています…" : run.busy ? "保存しています…" : "保存"} />}>
    <form id={formId} onSubmit={submit} noValidate>
      <p className="mt-1.5 text-meta text-muted">{spec.help}</p>
      <fieldset disabled={busy || run.canRecheck} className="min-w-0 border-0 p-0">
        <FloatingField label={spec.jaLabel} value={ja} onChange={setJa} multiline={spec.multiline} maxLength={spec.jaMax} rows={6} />
        <div className="mt-1.5 flex min-h-4 justify-end text-caption text-muted"><Count text={ja} limit={spec.jaMax} /></div>
        {auto ? <>
          <FloatingField label="英語" lang="en" value={en} onChange={setEn} multiline={spec.multiline} maxLength={enMax} rows={4} placeholder={canTranslate ? "空なら、保存するときに自動で作ります" : "英語ページに出す文です。英語で書くときは、ここに入れます"} />
          <div className="mt-1.5 flex min-h-4 items-center justify-between gap-3 text-caption text-muted">
            {showRetranslate ? <><span>日本語が変わりました。</span><button type="button" onClick={() => void retranslate()} className="text-ink underline underline-offset-4">英語を作り直す</button></> : <span />}
            <Count text={en} limit={enMax} />
          </div>
          {retransError ? <p role="alert" className="mt-1 text-caption text-danger">{retransError}</p> : null}
        </> : null}
      </fieldset>
      <DialogMessage message={run.message} />
    </form>
  </HostProfileDialog>;
}

const KIND_CARDS: readonly { kind: ProviderKind; label: string; detail: string; icon: "person" | "shop" }[] = [
  { kind: "PERSON", label: "個人", detail: "顔写真と名前で紹介", icon: "person" },
  { kind: "BUSINESS", label: "団体・お店", detail: "ロゴとメンバーで紹介", icon: "shop" },
];

function KindCards({ value, onChange }: { value: ProviderKind | null; onChange: (kind: ProviderKind) => void }) {
  return <div role="radiogroup" aria-label="種別" className="mt-4 grid grid-cols-2 gap-3 max-sm:grid-cols-1">
    {KIND_CARDS.map((card) => <label key={card.kind} className="relative min-w-0">
      <input type="radio" name="providerKind" value={card.kind} checked={value === card.kind} onChange={() => onChange(card.kind)} className="peer absolute inset-0 z-[1] size-full cursor-pointer opacity-0" />
      <span className="flex h-full flex-col items-start gap-3 rounded-xl border border-line-strong p-4 text-label text-ink peer-checked:border-ink peer-checked:bg-sand peer-checked:ring-1 peer-checked:ring-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-moss">
        <HostIcon name={card.icon} outline className="size-6" />
        <span>{card.label}<span className="mt-0.5 block text-meta text-muted">{card.detail}</span></span>
      </span>
    </label>)}
  </div>;
}

/** The host's name and kind. A host that has none yet needs both, so either row opens the same dialog. */
export function HostNameDialog({ focus, first, initial, save, onClose }: {
  focus: "name" | "kind";
  first: boolean;
  initial: { ja: string; en: string; kind: ProviderKind | null };
  save: (input: { ja: string; en: string; kind: ProviderKind | null }) => Promise<SaveResult> | SaveResult;
  onClose: () => void;
}) {
  const formId = useId();
  const [ja, setJa] = useState(initial.ja);
  const [en, setEn] = useState(initial.en);
  const [kind, setKind] = useState(initial.kind);
  const run = useDialogRun(onClose);
  const showName = first || focus === "name";
  const showKind = first || focus === "kind";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const issue = (showName ? publicNameIssue(ja, en) : null) ?? (showKind && !kind ? "種別を選んでください。" : null);
    if (issue) { run.setMessage(issue); return; }
    // A name changed to one with a reserved word is told here, under the field, before anything is sent (#911). The server still decides.
    const reserved = showName ? reservedNameIssue({ ja, en }, initial) : null;
    if (reserved) { run.setMessage(reserved.message, true); return; }
    // The name's own save leaves the kind as it is.
    void run.run(() => save({ ja, en, kind: showKind ? kind : null }));
  };
  const title = first ? "名前と種別" : focus === "name" ? "名前" : "種別";
  const dirty = (showName && (ja !== initial.ja || en !== initial.en)) || (showKind && kind !== initial.kind);
  return <HostProfileDialog title={title} busy={run.busy} dirty={dirty} onClose={onClose} footer={<SaveFooter run={run} formId={formId} label={run.busy ? "保存しています…" : "保存"} />}>
    <form id={formId} onSubmit={submit} noValidate>
      <p className="mt-1.5 text-meta text-muted">{showName ? "体験ページと一覧に出る、ホストの名前です。" : "体験ページでの見せ方が変わります。"}</p>
      <fieldset disabled={run.busy || run.canRecheck} className="min-w-0 border-0 p-0">
        {showName ? <>
          <FloatingField label="日本語" value={ja} onChange={setJa} maxLength={300} />
          <FloatingField label="英語" lang="en" value={en} onChange={setEn} maxLength={300} placeholder="空なら、英語ページにも日本語の名前を出します" />
        </> : null}
        {showKind ? <KindCards value={kind} onChange={setKind} /> : null}
      </fieldset>
      <DialogMessage message={run.message} contact={run.contact} />
    </form>
  </HostProfileDialog>;
}

/** A one-button confirmation (taking the profile down). */
export function HostProfileConfirmDialog({ title, body, confirm, onConfirm, onClose }: {
  title: string; body: ReactNode; confirm: string; onConfirm: () => Promise<SaveResult> | SaveResult; onClose: () => void;
}) {
  const formId = useId();
  const run = useDialogRun(onClose);
  return <HostProfileDialog title={title} busy={run.busy} onClose={onClose} footer={<SaveFooter run={run} formId={formId} label={run.busy ? "処理しています…" : confirm} />}>
    <form id={formId} noValidate onSubmit={(event) => { event.preventDefault(); void run.run(onConfirm); }}>
      <p className="mt-1.5 text-meta text-muted">{body}</p>
      <DialogMessage message={run.message} />
    </form>
  </HostProfileDialog>;
}
