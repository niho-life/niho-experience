"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  NOT_JOINED,
  participantStatus,
  timeInJapan,
  TRANSLATE_ROOM_STATUS,
  translateRoomsBffPath,
  type HostTranslateRoomEndResponse,
  type HostTranslateRoomResponse,
  type HostTranslateRoomStatusResponse,
} from "@/host/translate";
import { hostFetch } from "@/lib/host/client-session";
import { DANGER_BUTTON } from "./HostBookingDialogs";
import { HostConfirmDialog } from "./HostConfirmDialog";
import { hostActionClass } from "./host-ui";
import { QrCode } from "./QrCode";
import { StatusPill } from "./ui";

/*
 * 通訳を始める (#181): the host's way into 対面通訳 from a booking. Pressing it asks the BFF
 * for a room; the same place then shows ① the guest's QR (their invite URL, which their iPhone
 * opens as an App Clip), ② 自分の iPhone で開く (the host's own invite: a link on an iPhone, the
 * host's own QR anywhere else), ③ 参加状況, read again every 3 seconds while the page is
 * visible, and ④ 通訳を終了, confirmed in a <dialog>. The invite codes exist here only inside
 * the URLs the QRs encode: nothing writes them out, logs them or sends them anywhere else.
 */

/** 参加状況 is read again this often while the page is visible. */
export const TRANSLATE_POLL_MS = 3000;
const IPHONE = /iPhone|iPad|iPod/;

type Room = HostTranslateRoomResponse["room"];
type RoomStatus = HostTranslateRoomStatusResponse;

interface TranslatePanelState {
  room: Room | null;
  status: RoomStatus | null;
  busy: boolean;
  authorizationEnded: boolean;
  error: string;
  notice: string;
  stale: boolean;
  asking: boolean;
  ownQr: boolean;
}

const EMPTY_TRANSLATE_PANEL_STATE: TranslatePanelState = {
  room: null,
  status: null,
  busy: false,
  authorizationEnded: false,
  error: "",
  notice: "",
  stale: false,
  asking: false,
  ownQr: false,
};

interface TranslatePanelStateStore {
  read(key: string): TranslatePanelState;
  write(key: string, state: TranslatePanelState): void;
  subscribe(key: string, listener: () => void): () => void;
}

function createTranslatePanelStateStore(): TranslatePanelStateStore {
  const states = new Map<string, TranslatePanelState>();
  const listeners = new Map<string, Set<() => void>>();
  return {
    read: (key) => states.get(key) ?? EMPTY_TRANSLATE_PANEL_STATE,
    write: (key, state) => {
      states.set(key, state);
      listeners.get(key)?.forEach((listener) => listener());
    },
    subscribe: (key, listener) => {
      const subscribers = listeners.get(key) ?? new Set<() => void>();
      subscribers.add(listener);
      listeners.set(key, subscribers);
      return () => {
        subscribers.delete(listener);
        if (subscribers.size === 0) listeners.delete(key);
      };
    },
  };
}

const TranslatePanelStates = createContext<TranslatePanelStateStore | null>(null);
const emptyTranslatePanelSnapshot = () => EMPTY_TRANSLATE_PANEL_STATE;

/** Keep a booking's in-memory translation session when HostSidePanel changes its mobile/desktop container. */
export function HostTranslatePanelStateProvider({ children }: { children: ReactNode }) {
  const [states] = useState(createTranslatePanelStateStore);
  return <TranslatePanelStates.Provider value={states}>{children}</TranslatePanelStates.Provider>;
}

type TranslatePanelStatePatch = Partial<TranslatePanelState> | ((current: TranslatePanelState) => Partial<TranslatePanelState>);

function useTranslatePanelState(providerId: string, bookingId: string) {
  const providedStates = useContext(TranslatePanelStates);
  const [localStates] = useState(createTranslatePanelStateStore);
  const states = providedStates ?? localStates;
  const key = JSON.stringify([providerId, bookingId]);
  const subscribe = useCallback((listener: () => void) => states.subscribe(key, listener), [key, states]);
  const getSnapshot = useCallback(() => states.read(key), [key, states]);
  const state = useSyncExternalStore(subscribe, getSnapshot, emptyTranslatePanelSnapshot);
  const update = useCallback((patch: TranslatePanelStatePatch) => {
    const current = states.read(key);
    const next = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
    states.write(key, next);
  }, [key, states]);
  return [state, update] as const;
}

function startError(status: number): string {
  if (status === 401) return "ログイン状態を確認できません。ページを再読み込みして、必要なら NIHO でログインし直してください。";
  if (status === 403) return "この予約で通訳を始める権限がありません。ホストを切り替えるか、権限を確認してください。";
  if (status === 404) return "この予約では通訳を始められません。";
  if (status === 409) return "いまは通訳の部屋を作れません。しばらくしてからもう一度お試しください。";
  if (status === 429) return "通訳の利用上限に達しています。時間をおいてもう一度お試しいただくか、NIHOサポートにご相談ください。";
  return "通訳を始められませんでした。通信を確認して、もう一度お試しください。";
}

function endError(status: number): string {
  if (status === 401 || status === 403) return "権限を確認できません。ページを再読み込みしてください。";
  if (status === 404) return "この通訳はすでに終了しています。";
  return "通訳を終了できませんでした。通信を確認して、もう一度お試しください。";
}

function EndDialog({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const stay = useRef<HTMLButtonElement>(null);
  return (
    <HostConfirmDialog
      title="通訳を終了しますか？"
      description="2 人の通訳が止まり、この QR では参加できなくなります。"
      focusRef={stay}
      stayRef={stay}
      confirm={<button type="submit" className={DANGER_BUTTON}>通訳を終了する</button>}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}

export interface HostTranslatePanelProps {
  providerId: string;
  bookingId: string;
  /** Booking eligibility gates new rooms; an existing room must remain controllable after cancellation. */
  canStart?: boolean;
  requiresOpenConsole?: boolean;
  /** While another action on the booking is running. */
  disabled?: boolean;
  className?: string;
  /** The live booking screen also clears its booking details when NIHO revokes access. */
  onAuthorizationEnded?: (status: 401 | 403) => void;
}

export function HostTranslatePanel({ providerId, bookingId, canStart = true, requiresOpenConsole = false, disabled = false, className = "", onAuthorizationEnded }: HostTranslatePanelProps) {
  const base = translateRoomsBffPath(providerId, bookingId);
  const [panelState, updatePanelState] = useTranslatePanelState(providerId, bookingId);
  const { room, status, busy, authorizationEnded, error, notice, stale, asking, ownQr } = panelState;
  /** The last 参加状況 could not be read; the one shown is the last that could. */
  // Decided once, in the browser. The first render (the button alone) does not depend on it.
  const [onIphone] = useState(() => typeof navigator !== "undefined" && IPHONE.test(navigator.userAgent));
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const ended = status?.state === "ended";
  const live = room !== null && !ended;
  const revokeAccess = useCallback((responseStatus: 401 | 403) => {
    updatePanelState({
      authorizationEnded: true,
      room: null,
      status: null,
      stale: false,
      ownQr: false,
      asking: false,
      notice: "",
      error: startError(responseStatus),
    });
    onAuthorizationEnded?.(responseStatus);
  }, [onAuthorizationEnded, updatePanelState]);

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  // A room was just made: its heading takes focus (the button that was pressed is gone).
  useEffect(() => { if (room) headingRef.current?.focus(); }, [room]);

  // ③ 参加状況: every 3 seconds while the page is visible, nothing while it is hidden, until the room ends.
  useEffect(() => {
    if (!room || ended) return;
    let active = true;
    let running = false;
    let timer: number | undefined;
    const controller = new AbortController();
    const path = `${base}/${encodeURIComponent(room.id)}`;
    const read = async () => {
      let response: Response;
      try { response = await hostFetch(path, { signal: controller.signal }); } catch { if (active) updatePanelState({ stale: true }); return; }
      if (!active) return;
      if (response.status === 401 || response.status === 403) {
        active = false;
        controller.abort();
        window.clearTimeout(timer);
        revokeAccess(response.status);
        return;
      }
      if (response.status === 404) {
        // NIHO no longer has the room: it ended or expired on its side.
        updatePanelState((current) => ({ status: { state: "ended", host: current.status?.host ?? NOT_JOINED, guest: current.status?.guest ?? NOT_JOINED, usageMinutes: current.status?.usageMinutes ?? 0 }, notice: "通訳は終了しています。" }));
        return;
      }
      if (!response.ok) { updatePanelState({ stale: true }); return; }
      let value: RoomStatus;
      try { value = await response.json() as RoomStatus; } catch { if (active) updatePanelState({ stale: true }); return; }
      if (!active) return;
      updatePanelState({ status: value, stale: false });
    };
    const tick = async () => {
      if (!active || running) return;
      running = true;
      try { await read(); } finally { running = false; }
      if (active && document.visibilityState === "visible") {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void tick(), TRANSLATE_POLL_MS);
      }
    };
    const onVisibility = () => {
      if (!active) return;
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (document.visibilityState === "visible") void tick();
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [base, room, ended, revokeAccess, updatePanelState]);

  const start = async () => {
    if (!canStart || disabled || busy) return;
    updatePanelState({ busy: true, error: "", notice: "" });
    try {
      const response = await hostFetch(base, { method: "POST" });
      if (response.status === 401 || response.status === 403) { revokeAccess(response.status); return; }
      if (!response.ok) { updatePanelState({ error: startError(response.status) }); return; }
      const value = await response.json() as HostTranslateRoomResponse;
      updatePanelState({ room: value.room, status: null, stale: false, ownQr: false });
    } catch {
      updatePanelState({ error: startError(0) });
    } finally {
      updatePanelState({ busy: false });
    }
  };

  const end = async () => {
    if (!room) return;
    updatePanelState({ busy: true, error: "" });
    try {
      const response = await hostFetch(`${base}/${encodeURIComponent(room.id)}/end`, { method: "POST" });
      if (response.status === 401 || response.status === 403) { revokeAccess(response.status); return; }
      if (!response.ok) { updatePanelState({ error: endError(response.status) }); return; }
      const value = await response.json() as HostTranslateRoomEndResponse;
      updatePanelState((current) => ({ status: { state: value.state, host: current.status?.host ?? NOT_JOINED, guest: current.status?.guest ?? NOT_JOINED, usageMinutes: current.status?.usageMinutes ?? 0 }, notice: "通訳を終了しました。" }));
    } catch {
      updatePanelState({ error: endError(0) });
    } finally {
      updatePanelState({ busy: false });
    }
  };

  if (!canStart && !live && !notice && !error) return null;

  return (
    <div className={className}>
      {error ? <p ref={errorRef} tabIndex={-1} role="alert" className="mb-2.5 rounded-xl bg-danger-pale px-3 py-2 text-body   text-danger focus:outline-none">{error}</p> : null}
      {notice ? <p role="status" className="mb-2.5 rounded-xl bg-leaf-pale px-3 py-2 text-body   text-moss">{notice}</p> : null}
      {!live && !authorizationEnded && canStart ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <button type="button" disabled={disabled || busy} onClick={() => void start()} className={hostActionClass("outline", { small: true })}>
            {busy ? "準備しています…" : "通訳を始める"}
          </button>
          <p className="text-meta  text-muted">
            日英の対面通訳。2 人とも iPhone とマイク付きイヤフォンを使います。
            {requiresOpenConsole ? " 通訳中は別の端末でこの予約画面を開いておいてください。" : null}
          </p>
        </div>
      ) : live ? (
        <section aria-labelledby={headingId} className="rounded-xl border border-line p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 id={headingId} ref={headingRef} tabIndex={-1} className="font-sans text-heading    focus:outline-none">
              対面通訳
            </h3>
            <StatusPill status={TRANSLATE_ROOM_STATUS[status?.state ?? room.state]} />
          </div>
          {/* ① The QR the other person reads; ② the host's own way in. */}
          <div className="mt-3 grid gap-3 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-start">
            <QrCode
              value={ownQr ? room.hostInviteUrl : room.guestInviteUrl}
              label={ownQr ? "自分用の招待 QR コード" : "ゲスト用の招待 QR コード"}
              className="mx-auto w-full max-w-[160px] rounded-lg border border-line bg-canvas p-2 sm:mx-0"
            />
            <div className="min-w-0">
              <p className="text-body ">{ownQr ? "自分の iPhone で読み取ってください" : "相手に読み取ってもらってください"}</p>
              <p className="mt-1 text-body  text-muted">
                {ownQr ? "読み取ると、あなたの iPhone で通訳の画面が開きます。" : "読み取ると、相手の iPhone で参加の画面が開きます。アプリのインストールは要りません。"}
              </p>
              <p className="mt-1 text-meta text-muted">QR は {timeInJapan(room.expiresAt)} まで使えます</p>
              {requiresOpenConsole ? <p className="mt-1 text-meta text-muted">通訳中は、この予約画面を開いたままにしてください。</p> : null}
              <div className="mt-2.5 flex flex-wrap gap-2">
                {onIphone && !requiresOpenConsole ? (
                  <a href={room.hostInviteUrl} rel="noreferrer" className={hostActionClass("outline", { small: true })}>自分の iPhone で開く</a>
                ) : (
                  <button type="button" aria-pressed={ownQr} onClick={() => updatePanelState((current) => ({ ownQr: !current.ownQr }))} className={hostActionClass("outline", { small: true })}>
                    {ownQr ? "ゲスト用 QR に戻す" : requiresOpenConsole ? "自分用の QR を表示" : "自分の iPhone で開く"}
                  </button>
                )}
              </div>
            </div>
          </div>
          {/* ③ Who has joined. */}
          <dl aria-label="参加状況" className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3">
            {(["host", "guest"] as const).map((role) => (
              <div key={role} className="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
                <dt className="text-label ">{role === "host" ? "ホスト" : "ゲスト"}</dt>
                <dd><StatusPill status={participantStatus(status?.[role])} /></dd>
              </div>
            ))}
          </dl>
          <p className="mt-1.5 text-meta text-muted">
            {status ? `使用 ${status.usageMinutes} 分` : "参加状況を確認しています…"}
            {stale ? " · いまは参加状況を更新できません" : ""}
          </p>
          {/* ④ */}
          <div className="mt-3 border-t border-line pt-3">
            <button type="button" disabled={busy} onClick={() => updatePanelState({ asking: true })} className={DANGER_BUTTON}>通訳を終了</button>
          </div>
        </section>
      ) : null}
      {asking ? <EndDialog onConfirm={() => void end()} onClose={() => updatePanelState({ asking: false })} /> : null}
    </div>
  );
}
