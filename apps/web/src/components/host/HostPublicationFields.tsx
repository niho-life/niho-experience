"use client";

import { useId, useState } from "react";
import type { MapCoordinate } from "@/components/MapboxLocationMap";
import { consoleButtonClass } from "./host-ui";
import { FieldProblem, groupDigits } from "./HostEditorParts";
import { normalizeNumberText } from "./publication-terms";

/* 体験の編集の小さな入力部品。HostPublicationWorkspace から移しただけ (#841)。 */

export function Field({ label, value, onChange, onBlur, multiline = false, rows = 3, placeholder }: { label: string; value: string; onChange: (value: string) => void; onBlur?: () => void; multiline?: boolean; rows?: number; placeholder?: string }) {
  const common = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2 text-ink outline-none focus-visible:border-moss focus-visible:ring-2 focus-visible:ring-moss/20";
  return <label className="block text-label  text-ink">{label}{multiline ? <textarea value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} rows={rows} placeholder={placeholder} className={["text-body", (`${common} resize-y `)].filter(Boolean).join(" ")} /> : <input value={value} onChange={(event) => onChange(event.target.value)} onBlur={onBlur} placeholder={placeholder} className={["text-body", (`${common} `)].filter(Boolean).join(" ")} />}</label>;
}

export function ParticipantField({ label, value, onChange, min = 1, max, problem = null }: {
  label: string; value: string; onChange: (value: string) => void; min?: number; max: number;
  /** Why the number is not taken (under the row, tied to the input; #867). */
  problem?: string | null;
}) {
  const numeric = Number(normalizeNumberText(value));
  const current = Number.isSafeInteger(numeric) ? numeric : 0;
  const problemId = useId();
  return <div className="flex min-h-16 flex-wrap items-center justify-between gap-2 border-b border-line py-2">
    <span className="text-meta ">{label}</span>
    <div className="flex items-center gap-1.5">
      <button type="button" aria-label={`${label}を減らす`} disabled={!value || current < min} className={consoleButtonClass("secondary", "sm", "size-11 rounded-full")}
        onClick={() => onChange(current <= min ? "" : String(current - 1))}>−</button>
      <input aria-label={label} inputMode="numeric" value={value} aria-invalid={problem ? true : undefined} aria-describedby={problem ? problemId : undefined} onChange={(event) => onChange(event.target.value)}
        onBlur={() => { const next = normalizeNumberText(value); if (next !== value) onChange(next); }}
        className={`w-16 min-h-11 rounded-lg border text-center text-body tabular-nums focus-visible:outline-moss ${problem ? "border-warn bg-warn-pale" : "border-line"}`} />
      <button type="button" aria-label={`${label}を増やす`} disabled={current >= max} className={consoleButtonClass("secondary", "sm", "size-11 rounded-full")}
        onClick={() => onChange(String(Math.min(max, Math.max(min, current + 1))))}>＋</button>
    </div>
    {problem ? <div className="w-full text-right"><FieldProblem id={problemId}>{problem}</FieldProblem></div> : null}
  </div>;
}

export function MeetingCoordinatesEditor({ value, onChange, radius, onRadiusChange, approximate }: {
  value: MapCoordinate | null;
  onChange: (value: MapCoordinate | null) => void;
  radius: number;
  onRadiusChange: (radius: number) => void;
  approximate: boolean;
}) {
  const sourceLat = value?.lat ?? null;
  const sourceLng = value?.lng ?? null;
  const [coordinates, setCoordinates] = useState(() => ({
    sourceLat,
    sourceLng,
    lat: sourceLat === null ? "" : String(sourceLat),
    lng: sourceLng === null ? "" : String(sourceLng),
  }));
  if (coordinates.sourceLat !== sourceLat || coordinates.sourceLng !== sourceLng) {
    setCoordinates({
      sourceLat,
      sourceLng,
      lat: sourceLat === null ? "" : String(sourceLat),
      lng: sourceLng === null ? "" : String(sourceLng),
    });
  }
  const { lat, lng } = coordinates;
  const edit = (nextLat: string, nextLng: string) => {
    const parsedLat = Number(nextLat);
    const parsedLng = Number(nextLng);
    if (nextLat.trim() === "" || nextLng.trim() === "") { onChange(null); return; }
    if (Number.isFinite(parsedLat) && parsedLat >= -90 && parsedLat <= 90 && Number.isFinite(parsedLng) && parsedLng >= -180 && parsedLng <= 180) {
      onChange({ lat: parsedLat, lng: parsedLng });
    }
  };
  const input = "text-body mt-1 w-full rounded-xl border border-line bg-white px-3 py-2  text-ink outline-none focus-visible:border-moss focus-visible:ring-2 focus-visible:ring-moss/20";
  return <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-label  text-ink">緯度<input inputMode="decimal" value={lat} onChange={(event) => setCoordinates((current) => ({ ...current, lat: event.target.value }))} onBlur={() => edit(lat, lng)} className={input} /></label>
      <label className="block text-label  text-ink">経度<input inputMode="decimal" value={lng} onChange={(event) => setCoordinates((current) => ({ ...current, lng: event.target.value }))} onBlur={() => edit(lat, lng)} className={input} /></label>
    </div>
    {approximate ? <label className="block text-label  text-ink">公開する半径: {radius} m
      <input type="range" min={50} max={10_000} step={50} value={radius} disabled={!value} onChange={(event) => onRadiusChange(Number(event.target.value))} className="mt-2 w-full accent-moss disabled:opacity-45" />
    </label> : null}
  </div>;
}

/** The big amount of 料金 (#841): shown as ¥30,000, and as plain digits only while it is being typed in (so the caret never jumps). */
export function AmountInput({ id, value, onChange, className, problemId }: { id: string; value: string; onChange: (value: string) => void; className: string; /** The element that says why the amount is not taken (#867). */ problemId?: string }) {
  const [editing, setEditing] = useState(false);
  return <input id={id} inputMode="numeric" value={editing ? value : groupDigits(value)} aria-invalid={problemId ? true : undefined} aria-describedby={problemId}
    onFocus={() => setEditing(true)} onBlur={() => { setEditing(false); const next = normalizeNumberText(value); if (next !== value) onChange(next); }}
    onChange={(event) => onChange(event.target.value.replace(/[,，\s]/g, ""))} className={className} />;
}
