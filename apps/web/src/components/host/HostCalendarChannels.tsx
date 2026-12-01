"use client";

import { useEffect, useRef, useState } from "react";
import { HostContactLink } from "./HostContactLink";
import { StatusPill } from "./ui";

type ChannelLabel = "SYNCED" | "PENDING" | "CHECKING" | "ERROR" | "UNVERIFIED" | "HELD";

interface ChannelStatus {
  readonly occurrenceId: string;
  readonly site: string;
  readonly desired: "OPEN" | "CLOSED";
  readonly label: ChannelLabel;
}

export type HostChannelState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly channels: readonly ChannelStatus[] }
  | { readonly kind: "error" }
  | { readonly kind: "disabled" };

function decodeChannels(value: unknown): readonly ChannelStatus[] | null {
  if (!value || typeof value !== "object" || !("channels" in value) || !Array.isArray(value.channels)) return null;
  const decoded: ChannelStatus[] = [];
  for (const entry of value.channels) {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    if (typeof item.occurrenceId !== "string" || typeof item.site !== "string" || item.site.length === 0 || item.site.length > 120
      || (item.desired !== "OPEN" && item.desired !== "CLOSED")
      || (item.label !== "SYNCED" && item.label !== "PENDING" && item.label !== "CHECKING" && item.label !== "ERROR" && item.label !== "UNVERIFIED" && item.label !== "HELD")) return null;
    decoded.push({ occurrenceId: item.occurrenceId, site: item.site, desired: item.desired, label: item.label });
  }
  return decoded;
}

/** Polls only while this tab is visible. Each response belongs to one provider and one sequence. */
export function useHostChannelStatuses(providerId: string, refreshVersion: string, enabled = true): HostChannelState {
  const [state, setState] = useState<HostChannelState>({ kind: "loading" });
  const sequence = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let disabled = false;
    let initial = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    const clear = () => { if (timer) clearTimeout(timer); timer = null; controller?.abort(); controller = null; };
    const poll = async () => {
      if (!active || disabled || document.visibilityState !== "visible") return;
      const current = ++sequence.current;
      const requestController = new AbortController();
      controller = requestController;
      if (initial) setState({ kind: "loading" });
      try {
        const url = new URL("/host/calendar/channels", location.origin);
        url.searchParams.set("providerId", providerId);
        const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal: requestController.signal });
        if (!active || requestController.signal.aborted || current !== sequence.current) return;
        if (response.status === 404) {
          disabled = true;
          if (active && current === sequence.current) setState({ kind: "disabled" });
          return;
        }
        if (!response.ok) throw new Error("channel_read_failed");
        const channels = decodeChannels(await response.json());
        if (channels === null) throw new Error("channel_shape_failed");
        if (active && !requestController.signal.aborted && current === sequence.current) setState({ kind: "ready", channels });
      } catch {
        if (requestController.signal.aborted || !active || current !== sequence.current) return;
        setState({ kind: "error" });
      } finally {
        // An aborted visibility/provider request must not clear the replacement request or add a second timer.
        if (active && current === sequence.current) {
          initial = false;
          controller = null;
          if (!disabled && document.visibilityState === "visible") timer = setTimeout(() => void poll(), 20_000);
        }
      }
    };
    const visibility = () => {
      clear();
      sequence.current += 1;
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", visibility);
    if (document.visibilityState === "visible") void poll();
    return () => { active = false; sequence.current += 1; document.removeEventListener("visibilitychange", visibility); clear(); };
  }, [enabled, providerId, refreshVersion]);
  return enabled ? state : { kind: "disabled" };
}

function statusView(label: ChannelLabel): { label: string; tone: "ok" | "wait" | "draft" } {
  if (label === "SYNCED") return { label: "反映済み", tone: "ok" };
  if (label === "PENDING") return { label: "反映待ち", tone: "wait" };
  if (label === "CHECKING") return { label: "確認中", tone: "wait" };
  if (label === "UNVERIFIED") return { label: "未確認", tone: "draft" };
  // New OPEN waits until the Studio re-reads reservations after a stop. It is not reflected success.
  if (label === "HELD") return { label: "保留中", tone: "wait" };
  return { label: "要確認", tone: "wait" };
}

type SummaryKey = ChannelLabel | "LOADING" | "READ_FAILED" | "NONE";

/** The worst of this occurrence's channels (or all of them), as the key both the pill and the explanation come from. */
function summaryKey(state: HostChannelState, occurrenceId?: string): SummaryKey | null {
  if (state.kind === "disabled") return null;
  if (state.kind === "loading") return "LOADING";
  if (state.kind === "error") return "READ_FAILED";
  const channels = occurrenceId ? state.channels.filter((item) => item.occurrenceId === occurrenceId) : state.channels;
  if (channels.length === 0) return "NONE";
  for (const label of ["ERROR", "UNVERIFIED", "HELD", "CHECKING", "PENDING"] as const) if (channels.some((item) => item.label === label)) return label;
  return "SYNCED";
}

export function channelSummary(state: HostChannelState, occurrenceId?: string): { label: string; tone: "ok" | "wait" | "draft" } | null {
  const key = summaryKey(state, occurrenceId);
  if (key === null) return null;
  if (key === "LOADING") return { label: "確認中", tone: "draft" };
  if (key === "READ_FAILED") return { label: "要確認", tone: "wait" };
  if (key === "NONE") return { label: "未確認", tone: "draft" };
  return statusView(key);
}

/** 札のあとに添える、いまどうなっているか・することの1行（#866）。「することはありません」は、待てばよいとき。 */
export const CHANNEL_NOTES: Record<ChannelLabel | "READ_FAILED" | "NONE", string> = {
  SYNCED: "掲載先にも、この回の受付の状態が反映されています。",
  PENDING: "この回の変更を掲載先へ送る順番を待っています。しばらくすると反映されます。することはありません。",
  CHECKING: "掲載先に反映されたかを確かめています。終わるまで、することはありません。",
  UNVERIFIED: "掲載先の状態を、まだ確かめられていません。しばらく待っても変わらないときは、読み直してください。",
  HELD: "予約サイトの予約を読み直すまで、受付の再開は保留しています。することはありません。",
  ERROR: "掲載先に反映できていません。読み直しても変わらないときは、お問い合わせください。",
  READ_FAILED: "掲載先の状態を読めませんでした。この回の受付には影響しません。読み直してください。",
  NONE: "この回に当てはまる掲載先の状態は、まだありません。しばらく待っても変わらないときは、読み直してください。",
};
/** The states in which reading again is what the host can do. */
const CAN_READ_AGAIN: readonly SummaryKey[] = ["UNVERIFIED", "ERROR", "READ_FAILED", "NONE"];

export function HostCalendarChannelDetails({ state, occurrenceId, onReload }: { state: HostChannelState; occurrenceId: string; onReload?: () => void }) {
  const summary = channelSummary(state, occurrenceId);
  const key = summaryKey(state, occurrenceId);
  if (!summary || key === null) return null;
  const channels = state.kind === "ready" ? state.channels.filter((item) => item.occurrenceId === occurrenceId) : [];
  return <div className="space-y-3">
    <StatusPill status={summary} />
    {key === "LOADING" ? <p role="status" className="text-body text-muted">確認中…</p> : <p className="text-body text-muted">
      {CHANNEL_NOTES[key]}{key === "ERROR" ? <span className="ml-2 inline-block"><HostContactLink /></span> : null}
    </p>}
    {CAN_READ_AGAIN.includes(key) && onReload ? <button type="button" onClick={onReload} className="text-action-sm inline-flex min-h-11 items-center underline underline-offset-4">読み直す</button> : null}
    {channels.length ? <ul className="divide-y divide-line">{channels.map((channel, index) => <li key={`${channel.site}:${index}`} className="flex min-h-12 items-center justify-between gap-3 py-2"><strong className="min-w-0 truncate text-meta">{channel.site}</strong><StatusPill status={statusView(channel.label)} /></li>)}</ul> : null}
  </div>;
}
