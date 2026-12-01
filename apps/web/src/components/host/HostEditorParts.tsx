"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { HostInfoTip } from "./HostInfoTip";
import { normalizeNumberText } from "./publication-terms";

/* Small inputs of the host editor (体験の編集): fields that put their explanation behind an 「i」, rows, switches, and a plain dialog. */

export const EDITOR_INPUT = "block w-full min-h-10 rounded-[10px] border border-line-strong bg-canvas px-3 py-2 text-body text-ink outline-none focus-visible:border-moss focus-visible:ring-2 focus-visible:ring-moss/20 ";
const ROW_INPUT = "block w-full min-h-10 border-0 bg-transparent px-3 py-2 text-body text-ink outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-moss/20 ";

/** The other language's text under a field, read only (見比べる). */
export function EditorReference({ language, text }: { language: string; text: string }) {
  return <p className="mt-1.5 border-l-2 border-line pl-2.5 text-meta whitespace-pre-line text-muted"><b className="mr-2 text-meta text-muted">{language}</b>{text.trim() ? text : "（未入力）"}</p>;
}

export function EditorLabel({ htmlFor, label, small, info }: { htmlFor?: string; label: string; small?: string; info?: string }) {
  return (
    <div className="mb-1 flex items-center">
      <label htmlFor={htmlFor} className="text-label  text-ink">{label}{small ? <small className="ml-1.5 text-caption  text-muted">{small}</small> : null}</label>
      {info ? <HostInfoTip label={label}>{info}</HostInfoTip> : null}
    </div>
  );
}

/** The reason a field does not take what was typed, under the field and tied to it (#867). */
export function FieldProblem({ id, children }: { id: string; children: ReactNode }) {
  return <p id={id} aria-live="polite" className="mt-1 text-body text-danger">{children}</p>;
}

export function EditorField({ label, small, info, value, onChange, rows, placeholder, inputMode, reference, invalid = false, problem = null, autoFocus = false, className = "" }: {
  label: string; small?: string; info?: string; value: string; onChange: (value: string) => void; rows?: number; placeholder?: string;
  /** A number: full-width digits are made half-width when the field is left. */
  inputMode?: "numeric" | "decimal"; reference?: ReactNode; invalid?: boolean; /** Why the value is not taken (shown under the field). */ problem?: string | null; /** In a <dialog>: the field focus starts on. */ autoFocus?: boolean; className?: string;
}) {
  const id = useId();
  const problemId = `${id}-problem`;
  const tone = invalid || problem ? " border-warn bg-warn-pale" : "";
  return (
    <div className={`mt-3.5 first:mt-0 ${className}`.trim()}>
      <EditorLabel htmlFor={id} label={label} small={small} info={info} />
      {rows ? <textarea id={id} rows={rows} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} className={`${EDITOR_INPUT} resize-y${tone}`} />
        : <input id={id} value={value} placeholder={placeholder} inputMode={inputMode} autoFocus={autoFocus} aria-invalid={problem ? true : undefined} aria-describedby={problem ? problemId : undefined}
          onChange={(event) => onChange(event.target.value)} onBlur={inputMode ? () => { const next = normalizeNumberText(value); if (next !== value) onChange(next); } : undefined} className={`${EDITOR_INPUT}${tone}`} />}
      {problem ? <FieldProblem id={problemId}>{problem}</FieldProblem> : null}
      {reference}
    </div>
  );
}

/** A heading of a group of rows, with its explanation behind an 「i」. */
export function EditorSubheading({ id, label, small, info }: { id?: string; label: string; small?: string; info?: string }) {
  return (
    <p id={id} className="mt-5 mb-1.5 flex items-center text-body  first:mt-0">{label}{small ? <small className="ml-1.5 text-caption  text-muted">{small}</small> : null}{info ? <HostInfoTip label={label}>{info}</HostInfoTip> : null}</p>
  );
}

/** One line per row: an input, 「×」, and 「＋ 行を足す」. The caller drops empty rows when saving. */
export function EditorRows({ label, values, onChange, disabled, small, info, references, language }: {
  label: string; values: readonly string[]; onChange: (values: string[]) => void; disabled?: boolean; small?: string; info?: string;
  /** The other language's rows, read only under each row. */ references?: readonly string[]; language?: string;
}) {
  const headingId = useId();
  const focusLast = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusLast.current) return;
    focusLast.current = false;
    const inputs = root.current?.querySelectorAll("input");
    inputs?.[inputs.length - 1]?.focus();
  }, [values.length]);
  return (
    <div role="group" aria-labelledby={headingId} ref={root}>
      <EditorSubheading id={headingId} label={label} small={small} info={info} />
      <div>
        {values.length ? <div className="overflow-hidden rounded-xl border border-line-strong">
          {values.map((value, index) => (
          <div key={index} className="group border-t border-line first:border-t-0">
            <div className="grid grid-cols-[1fr_40px] items-start bg-canvas focus-within:bg-sand/35">
              <input aria-label={`${label} ${index + 1}`} value={value} disabled={disabled} onChange={(event) => onChange(values.map((item, at) => at === index ? event.target.value : item))}
                onKeyDown={(event) => {
                  // Enter moves on (a new row after the last one) instead of saving the form; a conversion being confirmed is left alone.
                  // Safari reports the Enter that confirms an IME conversion as keyCode 229 with isComposing already false.
                  if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
                  event.preventDefault();
                  if (index === values.length - 1) { focusLast.current = true; onChange([...values, ""]); return; }
                  root.current?.querySelectorAll("input")[index + 1]?.focus();
                }}
                className={ROW_INPUT} />
              <button type="button" disabled={disabled} aria-label={`${label} ${index + 1} を削除`} onClick={() => onChange(values.filter((_, at) => at !== index))} className="h-10 w-10 text-action text-muted hover:bg-sand hover:text-ink md:opacity-0 md:transition-opacity md:group-hover:opacity-100 md:group-focus-within:opacity-100">×</button>
            </div>
            {references && language && references[index] !== undefined ? <EditorReference language={language} text={references[index]!} /> : null}
          </div>
        ))}
        </div> : null}
        <button type="button" disabled={disabled} onClick={() => { focusLast.current = true; onChange([...values, ""]); }} className="mt-1.5 px-0.5 py-1.5 text-action-sm  text-moss">＋ 行を足す</button>
      </div>
    </div>
  );
}

export function EditorSwitch({ label, checked, onChange, disabled, info }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; info?: string }) {
  return (
    <div className="mt-4 flex items-center">
      <label className="flex cursor-pointer items-center gap-2.5 text-label  text-ink">
        <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="peer sr-only" />
        <span aria-hidden="true" className="relative h-[22px] w-[38px] shrink-0 rounded-full bg-line-strong transition-colors peer-checked:bg-moss peer-focus-visible:outline-3 peer-focus-visible:outline-moss after:absolute after:top-0.5 after:left-0.5 after:size-[18px] after:rounded-full after:bg-canvas after:transition-transform peer-checked:after:translate-x-4" />
        {label}
      </label>
      {info ? <HostInfoTip label={label}>{info}</HostInfoTip> : null}
    </div>
  );
}

/** A group of radio cards (掲載言語, 集合場所を見せる時期, 取消条件). */
export function EditorChoice<T extends string>({ legend, legendHidden = false, info, value, options, onChange, disabled, name }: {
  /** `legendHidden`: the section heading above already names the group, so the legend is for screen readers only. */
  legend: string; legendHidden?: boolean; info?: string; value: T; options: readonly { value: T; label: string; detail?: string }[]; onChange: (value: T) => void; disabled?: boolean; name: string;
}) {
  return (
    <fieldset className="mt-3.5 min-w-0 first:mt-0">
      <legend className={["text-label", (legendHidden ? "sr-only" : "mb-1 flex items-center p-0   text-ink")].filter(Boolean).join(" ")}>{legend}{info ? <HostInfoTip label={legend}>{info}</HostInfoTip> : null}</legend>
      <div className="grid gap-2">
        {options.map((option) => (
          <label key={option.value} className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 ${value === option.value ? "border-ink bg-sand" : "border-line-strong"}`}>
            <input type="radio" name={name} value={option.value} checked={value === option.value} disabled={disabled} onChange={() => onChange(option.value)} className="accent-moss" />
            <span><b className="block text-meta">{option.label}</b>{option.detail ? <span className="block text-meta text-muted">{option.detail}</span> : null}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export const EDITOR_DIALOG = "m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[460px] overflow-y-auto rounded-2xl border-0 bg-canvas p-0 text-meta  text-ink shadow-[0_20px_60px_rgb(0_0_0/0.2)] backdrop:bg-ink/40";

/** A modal <dialog> the page opens and closes with `open`. Esc and the backdrop-less close call `onClose`. Its content is only rendered while open. */
export function EditorDialog({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog ref={dialog} aria-labelledby={titleId} onClose={onClose} className={EDITOR_DIALOG}>
      {open ? <div className="px-4 py-4 md:px-5 md:py-5"><h2 id={titleId} className="mb-3 font-sans text-section ">{title}</h2>{children}</div> : null}
    </dialog>
  );
}

const UNIT_INPUT = "block min-h-10 rounded-[10px] border border-line-strong bg-canvas px-3 py-2 text-right text-body tabular-nums text-ink outline-none focus-visible:border-moss focus-visible:ring-2 focus-visible:ring-moss/20 ";

/** 30000 → 30,000. Only whole numbers of four digits or more; anything else is shown as typed. */
export function groupDigits(value: string): string {
  return /^\d{4,}$/.test(value) ? value.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : value;
}

/** A number with its unit beside it (¥, 人, 歳, %). `to` makes a range: two inputs joined by 〜. */
export function EditorUnitField({ label, small, info, prefix, suffix, value, onChange, to, inputMode = "numeric", width = "w-[120px]", placeholder, large = false, grouped = false, problem = null }: {
  label: string; small?: string; info?: string; prefix?: string; suffix?: string; value: string; onChange: (value: string) => void;
  to?: { label: string; value: string; onChange: (value: string) => void; problem?: string | null }; inputMode?: "numeric" | "decimal"; width?: string; placeholder?: string; large?: boolean;
  /** Why the value is not taken (shown under the fields, and tied to them). */
  problem?: string | null;
  /** An amount: shown with 桁区切り (30,000) except while it is being typed in. */
  grouped?: boolean;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const half = to ? "w-[72px]" : width;
  const shown = problem ?? to?.problem ?? null;
  const problemId = `${id}-problem`;
  const tied = shown ? { "aria-invalid": true as const, "aria-describedby": problemId } : {};
  const toNumbers = (current: string, change: (next: string) => void) => () => { const next = normalizeNumberText(current); if (next !== current) change(next); };
  return (
    <div className="mt-3.5 first:mt-0">
      <EditorLabel htmlFor={id} label={label} small={small} info={info} />
      <div className="flex items-center gap-2 text-body text-muted">
        {prefix ? <span>{prefix}</span> : null}
        <input id={id} value={grouped && !editing ? groupDigits(value) : value} inputMode={inputMode} placeholder={placeholder} {...tied} onFocus={grouped ? () => setEditing(true) : undefined} onBlur={() => { if (grouped) setEditing(false); toNumbers(value, onChange)(); }} onChange={(event) => onChange(grouped ? event.target.value.replace(/[,，\s]/g, "") : event.target.value)} className={["text-body", (large ? "min-w-0 flex-1 rounded-xl border border-line-strong px-3 py-2   tabular-nums focus-visible:outline-moss" : `${UNIT_INPUT} ${half}`)].filter(Boolean).join(" ")} />
        {to ? <><span>〜</span><input aria-label={to.label} value={to.value} inputMode={inputMode} {...tied} onChange={(event) => to.onChange(event.target.value)} onBlur={toNumbers(to.value, to.onChange)} className={`${UNIT_INPUT} ${half}`} /></> : null}
        {suffix ? <span>{suffix}</span> : null}
      </div>
      {shown ? <FieldProblem id={problemId}>{shown}</FieldProblem> : null}
    </div>
  );
}

/** A group of checkboxes drawn as cards (掲載言語: at least one stays checked, which the caller enforces). `detail` is a faint line under a row. */
export function EditorCheckList({ legend, legendHidden = false, info, options, onChange, disabled }: {
  legend: string; legendHidden?: boolean; info?: string; disabled?: boolean; onChange: (key: string, checked: boolean) => void;
  options: readonly { key: string; label: string; checked: boolean; detail?: string }[];
}) {
  return (
    <fieldset className="min-w-0">
      <legend className={["text-label", (legendHidden ? "sr-only" : "mb-1 flex items-center p-0   text-ink")].filter(Boolean).join(" ")}>{legend}{info ? <HostInfoTip label={legend}>{info}</HostInfoTip> : null}</legend>
      <div className="grid gap-2">
        {options.map((option) => (
          <label key={option.key} className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3.5 py-2.5 ${option.checked ? "border-ink bg-sand" : "border-line-strong"}`}>
            <input type="checkbox" checked={option.checked} disabled={disabled} onChange={(event) => onChange(option.key, event.target.checked)} className="mt-1 accent-moss" />
            <span><b className="block text-meta">{option.label}</b>{option.detail ? <span className="block text-meta text-muted [overflow-wrap:anywhere]">{option.detail}</span> : null}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
