"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { canAddOnDay, nowMs } from "./add-slot";
import { readRefusal, refusalText } from "./calendar-refusal";
import { hostErrorText } from "./host-request-error";
import { HostLeaveDialog, useHostLeaveGuard } from "./HostLeaveGuard";
import { dayHeading, dayOccurrences, movedDate, parseCalendarView, rangeKey, todayInTokyo, viewRange, weekDays, type CalendarView } from "./calendar-ui";
import { HostCalendarAddSheet } from "./HostCalendarAddSheet";
import { CHANNEL_NOTES, useHostChannelStatuses } from "./HostCalendarChannels";
import { HostCalendarDayPanel } from "./HostCalendarDayPanel";
import { HostCalendarGoogleBanner, HostCalendarGoogleSheet } from "./HostCalendarGoogleSheet";
import { googleState, mergeGoogleRead } from "./google-state";
import { HostCalendarHeader } from "./HostCalendarHeader";
import { HostCalendarMonthView } from "./HostCalendarMonthView";
import { HostCalendarOccurrenceSheet, type SalesChange } from "./HostCalendarOccurrenceSheet";
import { HostNotice } from "./HostNotice";
import { HostSidePanel } from "./HostSidePanel";
import { HostWeekCalendar } from "./HostWeekCalendar";

type Occurrence = HostCalendarData["occurrences"][number];
type DialogState =
  | { kind: "add"; day: string; time?: string; trigger: HTMLElement }
  | { kind: "occurrence"; item: Occurrence; anchor: HTMLElement }
  | { kind: "google"; anchor: HTMLElement };
type PendingCalendarCommand = {
  readonly request: Record<string, unknown>;
  readonly focusDate?: string;
  readonly sales?: SalesChange & { readonly id: string };
};
type MutationError = { readonly message: string; readonly retryCommand?: boolean; readonly reread?: boolean; readonly reauth?: boolean };
/** Where this range's data stands. `null` is "not asked yet / asked again": nothing is fresh and the read is under way. */
/** While Google's busy read is older than it should be, the screen reads again by itself (each read also asks the server to refresh it); after this many it says so and offers the button. */
const STALE_RECHECK_MS = 8_000;
const STALE_RECHECKS = 3;

/** Google's busy read is only late (connected, readable, older than its freshness): the case the screen reads again by itself (#860). */
const isGoogleLate = (data: HostCalendarData) => data.scope === "MEMBER" && data.google.connected && data.google.syncStatus === "STALE" && data.google.needsReconnect !== true;

type RangePhase = { readonly key: string; readonly kind: "fresh" } | { readonly key: string; readonly kind: "failed"; readonly message: string | null };

const VIEW_STORAGE_KEY = "niho-host-calendar-view";
const viewListeners = new Set<() => void>();

function readStoredView(): CalendarView | null {
  try { return parseCalendarView(window.localStorage.getItem(VIEW_STORAGE_KEY)); } catch { return null; }
}

function storeView(view: CalendarView) {
  try { window.localStorage.setItem(VIEW_STORAGE_KEY, view); } catch { /* storage is off: the view is the month next time */ }
  for (const listener of viewListeners) listener();
}

/** The last view the host used (月/週/日). `undefined` until the browser answers, so the server and hydration agree. */
function useStoredView(): CalendarView | null | undefined {
  return useSyncExternalStore(
    (listener) => {
      viewListeners.add(listener);
      window.addEventListener("storage", listener);
      return () => { viewListeners.delete(listener); window.removeEventListener("storage", listener); };
    },
    readStoredView,
    () => undefined,
  );
}

const WIDE = "(min-width: 1024px)";

/** From `lg` the day sits in a column beside the calendar; below it, in a sheet. */
function useWide(): boolean {
  return useSyncExternalStore(
    (listener) => { const query = window.matchMedia(WIDE); query.addEventListener("change", listener); return () => query.removeEventListener("change", listener); },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

function ErrorMessage({ error, onRetry, onReread, onRelease }: { error: MutationError; onRetry: () => void; onReread: () => void; onRelease: () => void }) {
  const link = "text-action-sm inline-flex min-h-11 items-center underline underline-offset-4";
  return <HostNotice tone="stop" action={error.reauth || error.retryCommand || error.reread ? <span className="flex flex-wrap gap-x-4">
    {error.reauth ? <a href="/host" target="_blank" rel="noreferrer" className={link}>ログイン</a> : null}
    {error.retryCommand ? <button type="button" onClick={onRetry} className={link}>同じ内容で再送</button> : null}
    {error.retryCommand ? <button type="button" onClick={onRelease} className={link}>最新の状態を読み直す</button> : null}
    {error.reread ? <button type="button" onClick={onReread} className={link}>再読込</button> : null}
  </span> : undefined}>{error.message}</HostNotice>;
}

/** Experience-owned host calendar. Browser state never decides inventory or authorization. */
export function HostCalendarWorkspace({
  providerId,
  initialExperienceId,
  apiPath = "/host/calendar/data",
  draftPreparation = false,
  productEditBase = "/host/experiences",
  canOpenBookings = false,
  canOpenProduct = true,
  pageNotices = [],
}: {
  providerId: string;
  initialExperienceId: string | null;
  apiPath?: string;
  draftPreparation?: boolean;
  productEditBase?: string;
  canOpenBookings?: boolean;
  canOpenProduct?: boolean;
  pageNotices?: readonly string[];
}) {
  /** The host's screen (#839): 月・週・日, the day beside the calendar. The admin's 開催枠の準備 keeps its week and day and its sheets. */
  const airy = !draftPreparation;
  const wide = useWide();
  const searchParams = useSearchParams();
  const urlView = airy ? parseCalendarView(searchParams.get("view")) : null;
  const storedView = useStoredView();
  const [adminView, setAdminView] = useState<"week" | "day">("week");
  const view: CalendarView | null = airy ? urlView ?? (storedView === undefined ? null : storedView ?? "month") : adminView;
  const [today] = useState(todayInTokyo);
  const [selectedDate, setSelectedDate] = useState(today);
  const [selectedOccurrenceId, setSelectedOccurrenceId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [selectedProducts, setSelectedProducts] = useState<readonly string[] | null>(null);
  const [snapshot, setSnapshot] = useState<{ key: string; data: HostCalendarData } | null>(null);
  const [phase, setPhase] = useState<RangePhase | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<MutationError | null>(null);
  const [saving, setSaving] = useState(false);
  const [airbnbBusy, setAirbnbBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  /** How many times the screen has quietly read again while Google's busy read is late (#860). */
  const [staleChecks, setStaleChecks] = useState(0);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [pendingCommand, setPendingCommand] = useState<PendingCalendarCommand | null>(null);
  const [salesChange, setSalesChange] = useState<(SalesChange & { id: string }) | null>(null);
  const [salesPatch, setSalesPatch] = useState<{ id: string; status: "OPEN" | "CLOSED" } | null>(null);
  const [occurrenceEditResetKey, setOccurrenceEditResetKey] = useState(0);
  const requestSequence = useRef(0);
  const initialExperiencePending = useRef(true);
  const refreshWasSave = useRef<string | null>(null);
  const savingRef = useRef(false);

  const range = useMemo(() => view ? viewRange(view, selectedDate) : null, [view, selectedDate]);
  const fromDate = range?.from ?? null;
  const toDate = range?.to ?? null;
  const activeKey = range ? rangeKey(range) : null;
  const days = useMemo(() => weekDays(selectedDate), [selectedDate]);
  const data = snapshot?.data ?? null;
  const dataFresh = phase !== null && phase.key === activeKey && phase.kind === "fresh";
  const readError = phase !== null && phase.key === activeKey && phase.kind === "failed" ? phase.message : null;
  const loading = activeKey !== null && (phase === null || phase.key !== activeKey);
  const [channelReload, setChannelReload] = useState(0);
  const channelSnapshot = useHostChannelStatuses(providerId, `${activeKey ?? "none"}:${nonce}:${channelReload}`, !draftPreparation);
  const channels = useMemo(() => channelSnapshot.kind === "disabled" ? channelSnapshot
    : !dataFresh || saving || pendingCommand ? { kind: "loading" as const } : channelSnapshot, [channelSnapshot, dataFresh, pendingCommand, saving]);
  const warnedIds = useMemo(() => new Set(channels.kind === "ready" ?
    channels.channels.filter((item) => item.label === "ERROR" || item.label === "HELD").map((item) => item.occurrenceId) : []), [channels]);
  const invalidateData = useCallback(() => {
    requestSequence.current += 1;
    setPhase(null);
  }, []);

  // The host's screen keeps its view in the address (back and share work) as well as in the browser; a visit without it starts on the last one used.
  useEffect(() => {
    if (!airy || urlView !== null || view === null) return;
    const url = new URL(window.location.href);
    url.searchParams.set("view", view);
    window.history.replaceState(null, "", url);
  }, [airy, urlView, view]);

  useEffect(() => {
    if (!fromDate || !toDate) return;
    const key = `${fromDate}:${toDate}`;
    const controller = new AbortController();
    const sequence = ++requestSequence.current;
    const current = () => !controller.signal.aborted && sequence === requestSequence.current;
    const url = new URL(apiPath, location.origin);
    url.search = new URLSearchParams({ providerId, fromDate, toDate }).toString();
    void fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          // 準備中（まだ使えるように設定されていない）と、いま読めないだけの障害を分ける。
          const refusal = response.status === 503 ? await response.json().catch(() => null) as { error?: string } | null : null;
          throw new Error(refusal?.error === "calendar_not_configured" ? "カレンダーを準備しています。" : response.status === 503 ? "いまカレンダーを読み込めません。時間をおいて、もう一度お試しください。" : "カレンダーを読み込めませんでした。");
        }
        return response.json() as Promise<HostCalendarData>;
      })
      .then((result) => {
        if (!current()) return;
        setSnapshot({ key, data: result });
        setStaleChecks((count) => isGoogleLate(result) ? count : 0);
        setPhase({ key, kind: "fresh" });
        setSalesPatch(null);
        if (initialExperiencePending.current) {
          initialExperiencePending.current = false;
          setSelectedProducts(initialExperienceId && result.experiences.some((item) => item.id === initialExperienceId) ? [initialExperienceId] : null);
        } else {
          setSelectedProducts((current) => {
            const valid = current?.filter((id) => result.experiences.some((item) => item.id === id));
            return valid && valid.length < result.experiences.length ? valid : null;
          });
        }
        setDialog((current) => {
          if (current?.kind !== "occurrence") return current;
          const item = result.occurrences.find((candidate) => candidate.id === current.item.id);
          return item ? { ...current, item } : current;
        });
        setNotice(refreshWasSave.current);
        refreshWasSave.current = null;
      })
      .catch((error: unknown) => {
        if (!current()) return;
        if (refreshWasSave.current) {
          setNotice("保存済み・表示を更新できません");
          refreshWasSave.current = null;
          setPhase({ key, kind: "failed", message: null });
        } else setPhase({ key, kind: "failed", message: hostErrorText(error, "読み込みに失敗しました。時間をおいて、もう一度お試しください。") });
      });
    return () => controller.abort();
  }, [apiPath, fromDate, initialExperienceId, nonce, providerId, toDate]);

  /** A save is running, its result is unknown, or Airbnb is being set up: nothing moves to another day, occurrence, period or view. */
  const locked = saving || pendingCommand !== null || airbnbBusy;
  const lockReason = saving ? "保存しています。終わるまで、ほかの日や回へは移れません。"
    : pendingCommand ? "保存結果を確認できません。同じ内容で再送するまで、ほかの日や回へは移れません。"
      : airbnbBusy ? "Airbnb の連携を処理しています。終わるまで、ほかの日や回へは移れません。" : undefined;
  const isLocked = () => locked || savingRef.current;

  const changeView = (next: CalendarView) => {
    if (isLocked() || next === view) return;
    if (!airy) { if (next !== "month") setAdminView(next); return; }
    storeView(next);
    const url = new URL(window.location.href);
    url.searchParams.set("view", next);
    window.history.pushState(null, "", url);
  };
  const chooseDate = (date: string) => {
    if (isLocked()) return;
    setMutationError(null);
    setSalesChange(null);
    setSelectedDate(date);
    setSelectedOccurrenceId(null);
  };
  const chooseDay = (date: string, open: boolean) => {
    chooseDate(date);
    if (open && !wide && !isLocked()) setSheetOpen(true);
  };
  const chooseOccurrence = (item: Occurrence) => {
    if (isLocked()) return;
    setMutationError(null);
    setSalesChange(null);
    setSelectedDate(item.localDate);
    setSelectedOccurrenceId(item.id);
    if (!wide) setSheetOpen(true);
  };
  const move = (direction: -1 | 1) => { if (view) chooseDate(movedDate(view, selectedDate, direction)); };
  const refresh = useCallback(() => {
    invalidateData();
    setNonce((value) => value + 1);
  }, [invalidateData]);
  const refreshAfterSave = (message: string | null, focusDate?: string) => {
    refreshWasSave.current = message;
    if (focusDate) setSelectedDate(focusDate);
    // Another period loads by itself; the same one is read again.
    if (focusDate && view && rangeKey(viewRange(view, focusDate)) !== activeKey) return;
    refresh();
  };
  // Nothing may clear the message of a save whose result is unknown (it carries 「同じ内容で再送」): every entrance that did is stopped while one runs.
  const reread = () => { if (savingRef.current || pendingCommand !== null) return; setMutationError(null); refresh(); };
  // 結果不明から抜ける (#866): the same command can no longer be sent, and the screen reads what the server holds now, which is how the host sees whether it was saved.
  const releaseUnknown = () => {
    if (savingRef.current) return;
    setPendingCommand(null);
    setMutationError(null);
    setNotice(null);
    refresh();
  };
  // Leaving while a save runs or its result is unknown asks first (a form that is not saved yet is the add sheet's own to ask about).
  const leaveMode = saving ? "saving" as const : pendingCommand !== null ? "unknown" as const : null;
  const leaveGuard = useHostLeaveGuard(leaveMode);
  const editable = dataFresh && Boolean(data?.canEdit && !data.preview);
  const blocked = saving || pendingCommand !== null;
  const canAdd = !locked && editable && Boolean(data?.experiences.length);
  const google = !draftPreparation && data?.scope === "MEMBER" ? data.google : null;
  // The admin's calendar shows none of this (google is null there), so it reads nothing again either.
  const googleStale = google !== null && data !== null && isGoogleLate(data);
  // 確認しています (#860): a read that is only late is read again on its own, quietly (no loading state, no lock), and the line goes away once it is current.
  // It takes only Google's state and each occurrence's availabilityReason from the answer (mergeGoogleRead): never the versions a form already open will be saved against.
  useEffect(() => {
    if (!googleStale || !dataFresh || !fromDate || !toDate || locked || staleChecks >= STALE_RECHECKS) return;
    const controller = new AbortController();
    const key = `${fromDate}:${toDate}`;
    const timer = window.setTimeout(() => {
      const sequence = requestSequence.current;
      const url = new URL(apiPath, location.origin);
      url.search = new URLSearchParams({ providerId, fromDate, toDate }).toString();
      void fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
        .then((response) => response.ok ? response.json() as Promise<HostCalendarData> : Promise.reject(new Error("read")))
        .then((result) => {
          if (controller.signal.aborted) return;
          if (sequence === requestSequence.current && !savingRef.current) setSnapshot((current) => current !== null && current.key === key ? { key, data: mergeGoogleRead(current.data, result) } : current);
          // Late again counts as one more try; current clears the count (the line goes away with the data).
          setStaleChecks((count) => isGoogleLate(result) ? count + 1 : 0);
        })
        .catch(() => { if (!controller.signal.aborted) setStaleChecks((count) => count + 1); });
    }, STALE_RECHECK_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [apiPath, dataFresh, fromDate, googleStale, locked, providerId, staleChecks, toDate]);

  const mutate = async (body?: Record<string, unknown>, focusDate?: string, sales?: SalesChange & { id: string }) => {
    // While a result is unknown only its own resend (no body) goes on: another action must not be sent in its place.
    if (savingRef.current || (pendingCommand ? body !== undefined : !body || !editable)) return;
    const retrying = pendingCommand !== null;
    const command = pendingCommand ?? { request: { providerId, ...body, commandId: crypto.randomUUID() }, focusDate, sales };
    setPendingCommand(command);
    savingRef.current = true;
    setSaving(true);
    setMutationError(null);
    setNotice(null);
    try {
      const response = await fetch(apiPath, {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command.request),
      });
      if (!response.ok) {
        // A resend that is refused for what the input is (400, 404, 409, 410, 422) is an answer, not a lost one: the command was not saved, so the screen is let go
        // and says why. Only what stands between the host and the server (login, permission, a limit) leaves the same command to be sent again (#866).
        const answered = [400, 404, 409, 410, 422].includes(response.status);
        if (retrying && response.status >= 400 && response.status < 500 && !answered) {
          setMutationError({ message: "保存結果を確認できません。ログインと権限を確認してください。", retryCommand: true, reauth: response.status === 401 || response.status === 403 });
        } else if (response.status >= 400 && response.status < 500) {
          // 断られた理由を、直すところが分かる文にする（#866）。入力は残る。重なり・予約は画面のデータが古いわけではないので、読み直さない。
          setPendingCommand(null);
          const { message, reread } = refusalText(command.request.action, response.status, await readRefusal(response));
          if (reread) invalidateData();
          setMutationError({ message, ...(reread ? { reread: true } : {}) });
        } else {
          setMutationError({ message: "保存結果を確認できません。", retryCommand: true });
        }
        return;
      }
      setPendingCommand(null);
      if (command.sales) {
        const change = command.sales;
        setSalesChange(change);
        setSalesPatch({ id: change.id, status: change.desired });
        refreshAfterSave(change.desired === "CLOSED" ? "受付を休止しました" : "受付を再開しました");
      } else {
        // A change to the date or the repetition ends the sheet's task, as the dialog did; the side column (lg) stays.
        if (command.request.action === "rescheduleOccurrence") setOccurrenceEditResetKey((value) => value + 1);
        setDialog(null);
        setSheetOpen(false);
        if (command.request.action === "createRule") setSelectedOccurrenceId(null);
        refreshAfterSave(command.request.action === "createRule" ? "追加しました" : "保存しました", command.focusDate);
      }
    } catch {
      setMutationError({ message: "保存結果を確認できません。", retryCommand: true });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const mutateGoogle = async (action: "sync" | "disconnect"): Promise<boolean> => {
    if (savingRef.current || pendingCommand !== null || !dataFresh || !google?.canManage) return false;
    savingRef.current = true;
    setSaving(true);
    setMutationError(null);
    try {
      const response = await fetch("/host/calendar/google", {
        method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ providerId, action }),
      });
      if (!response.ok) throw new Error("Google カレンダーを更新できませんでした。");
      refreshAfterSave("保存しました");
      return true;
    } catch (error) {
      setMutationError({ message: hostErrorText(error, "更新に失敗しました。時間をおいて、もう一度お試しください。") });
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const openAdd = (day: string, trigger: HTMLElement, time?: string) => {
    if (!canAdd) return;
    setMutationError(null);
    setDialog({ kind: "add", day, time, trigger });
  };
  const openLegacyOccurrence = (item: Occurrence, anchor: HTMLElement) => {
    if (isLocked()) return;
    setMutationError(null);
    setSalesChange(null);
    setDialog({ kind: "occurrence", item, anchor });
  };
  const closeDialog = () => {
    if (savingRef.current || pendingCommand || airbnbBusy) return;
    setMutationError(null);
    setDialog(null);
    if (!dataFresh) refresh();
  };
  const closeSheet = () => {
    if (isLocked()) return;
    setMutationError(null);
    setSheetOpen(false);
    if (!dataFresh) refresh();
  };
  const selectDayView = (day: string) => {
    if (isLocked()) return;
    chooseDate(day);
    changeView("day");
  };
  const changeSales = (item: Occurrence, desired: "OPEN" | "CLOSED", undo = false) => void mutate({
    action: "setSalesState", occurrenceId: item.id, expectedVersion: item.salesStateVersion ?? null, desiredState: desired,
  }, undefined, { id: item.id, previous: item.status === "CLOSED" ? "CLOSED" : "OPEN", desired, undo });

  const noticeBlock = notice ? notice.includes("更新できません")
    ? <HostNotice tone="warn" action={<button type="button" onClick={reread} className="text-action-sm inline-flex min-h-11 items-center underline underline-offset-4">再読込</button>}>{notice}</HostNotice>
    : <p role="status" className="text-body flex flex-wrap items-center gap-2 rounded-2xl bg-leaf-pale px-5 py-3 text-moss">{notice}</p> : null;
  const errorBlock = mutationError ? <ErrorMessage error={mutationError} onRetry={() => void mutate()} onReread={reread} onRelease={releaseUnknown} />
    : readError ? <ErrorMessage error={{ message: readError, reread: true }} onRetry={() => undefined} onReread={reread} onRelease={releaseUnknown} /> : null;
  const sheet = sheetOpen && !wide;
  const visibleData = snapshot !== null && snapshot.key === activeKey && (dataFresh || readError === null || selectedOccurrenceId !== null || dialog !== null) ? snapshot.data : null;
  const occurrences = useMemo(() => (visibleData?.occurrences ?? [])
    .filter((item) => selectedProducts === null || selectedProducts.includes(item.experienceId))
    .map((item) => salesPatch?.id === item.id ? { ...item, status: salesPatch.status, availabilityReason: salesPatch.status === "CLOSED" ? "MANUALLY_CLOSED" as const : item.availabilityReason } : item),
  [salesPatch, selectedProducts, visibleData]);
  const gState = google ? googleState(google, {
    salesStopped: occurrences.some((item) => item.availabilityReason === "GOOGLE_SYNC_UNAVAILABLE" || item.availabilityReason === "RESOURCE_GOOGLE_UNAVAILABLE"),
    stalled: googleStale && staleChecks >= STALE_RECHECKS, today,
  }) : null;
  const openGoogle = (anchor: HTMLElement) => { if (isLocked()) return; setMutationError(null); setDialog({ kind: "google", anchor }); };
  const productIndexes = useMemo(() => new Map((data?.experiences ?? []).map((item, index) => [item.id, index])), [data]);
  const addDefaultProduct = data?.experiences.find(({ id }) => selectedProducts === null || selectedProducts.includes(id))?.id
    ?? data?.experiences[0]?.id ?? "";
  const dayItems = useMemo(() => dayOccurrences(occurrences, selectedDate), [occurrences, selectedDate]);
  const selectedItem = dayItems.find((item) => item.id === selectedOccurrenceId) ?? dayItems[0] ?? null;
  const showAddAtAll = Boolean(visibleData?.canEdit && !visibleData.preview && visibleData.experiences.length);
  // 過ぎた日と、受付の締切前に始められる時間がもう無い日には、「この日に開催を追加」を出さない（#866）。ヘッダーの「開催日を追加」は次の空いた日時から始める。
  // The day can be added to when any experience that can be added has a start left before its own deadline: the shortest of their usual deadlines decides.
  const usualCutoffs = (visibleData?.experiences ?? []).map((item) => visibleData?.rules.find((rule) => rule.experienceId === item.id)?.bookingCutoffMinutes ?? 120);
  const shortestCutoff = usualCutoffs.length > 0 ? Math.min(...usualCutoffs) : 120;
  const dayAddable = !showAddAtAll || canAddOnDay(selectedDate, today, shortestCutoff, nowMs());
  const showAdd = showAddAtAll && dayAddable;
  const addNote = showAddAtAll && !dayAddable ? selectedDate < today ? "過ぎた日には開催日を追加できません" : "この日は、受付の締切前に始められる時間がありません" : null;
  const cover = (experienceId: string) => data?.experiences.find(({ id }) => id === experienceId)?.cover;
  const panelFeedback = dialog === null ? <>{errorBlock}{sheet && notice?.includes("更新できません") ? noticeBlock : null}</> : null;
  const mainFeedback = airy ? dialog === null && !sheet ? <>{noticeBlock}{wide ? null : errorBlock}</> : null
    : dialog === null ? <>{noticeBlock}{errorBlock}</> : null;
  const multiProduct = (data?.experiences.length ?? 0) > 1 && (selectedProducts === null || selectedProducts.length > 1);
  const noticeRail = "shrink-0 space-y-2 px-4 pb-3 sm:px-6 xl:px-12 [&:empty]:hidden";

  const left = <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    {view === null ? <p role="status" className="mt-8 text-center text-muted">読み込んでいます…</p> : <>
      <HostCalendarHeader airy={airy} title={draftPreparation ? "代理登録の開催枠" : "カレンダー"} apiPath={apiPath} providerId={providerId}
        data={data} view={view} days={days} day={selectedDate} today={today} google={gState} canAdd={canAdd} navLocked={airy && locked}
        selectedProducts={selectedProducts} onFilter={(products) => { if (!isLocked()) setSelectedProducts(products); }} onView={changeView} onMove={move} onDate={chooseDate}
        onGoogle={openGoogle}
        onAdd={(anchor) => openAdd(selectedDate, anchor)} />
      {draftPreparation ? <div className="shrink-0 px-2 py-2 md:px-5">
        <p className="rounded-xl bg-sand px-3 py-2 text-body text-muted">非公開下書きの開催枠と定員を準備します。公開・停止・既存枠の販売操作はOWNER本人の通常画面で行います。</p>
        {initialExperienceId ? <Link href={`${productEditBase}/${encodeURIComponent(initialExperienceId)}`} className="inline-flex min-h-11 items-center text-action-sm  underline underline-offset-4">商品編集へ戻る</Link> : null}
      </div> : null}
      <div className={noticeRail}>
        {pageNotices.map((message) => <HostNotice key={message} tone="warn">{message}</HostNotice>)}
        {gState ? <HostCalendarGoogleBanner state={gState} providerId={providerId} disabled={blocked || !dataFresh} onSync={() => void mutateGoogle("sync")} /> : null}
        {channels.kind === "error" ? <HostNotice tone="warn" action={<button type="button" onClick={() => setChannelReload((count) => count + 1)} className="text-action-sm inline-flex min-h-11 items-center underline underline-offset-4">読み直す</button>}>{CHANNEL_NOTES.READ_FAILED}</HostNotice> : null}
        {lockReason && !wide && !sheet ? <HostNotice tone="quiet">{lockReason}</HostNotice> : null}
        {mainFeedback}
      </div>
      {loading && !visibleData ? <p role="status" className="mt-8 text-center text-muted">読み込んでいます…</p> : null}
      {view === "month" ? <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-4 sm:px-6 xl:px-12">
        <HostCalendarMonthView month={selectedDate} today={today} selectedDay={selectedDate} occurrences={occurrences} busyIntervals={visibleData?.scope === "MEMBER" ? visibleData.busyIntervals : []}
          warnedIds={warnedIds} cover={cover} multiProduct={multiProduct} ready={visibleData !== null} locked={locked}
          canEditSales={Boolean(visibleData?.canEdit && !visibleData.preview)} salesDisabled={blocked || !dataFresh} showAdd={showAdd} addNote={addNote} canAdd={canAdd}
          onSelectDay={(day, { open }) => chooseDay(day, open)} onOpenOccurrence={chooseOccurrence} onSales={(item, desired) => changeSales(item, desired)}
          onAdd={(day, anchor) => openAdd(day, anchor)} onOpenDayView={selectDayView} onMove={move} />
      </div> : <HostWeekCalendar key={fromDate ?? "week"} airy={airy} selectedId={airy ? selectedItem?.id ?? null : null} locked={locked} days={days} selectedDay={selectedDate} today={today} view={view}
        occurrences={occurrences} busyIntervals={!draftPreparation && visibleData?.scope === "MEMBER" ? visibleData.busyIntervals : []} productIndexes={productIndexes} warnedIds={warnedIds}
        showAdd={showAddAtAll} canAdd={canAdd} onOpen={(item, anchor) => airy ? chooseOccurrence(item) : openLegacyOccurrence(item, anchor)}
        onAdd={(day, time, anchor) => openAdd(day, anchor, time)} onMove={move} onSelectDay={airy ? selectDayView : (day) => { chooseDate(day); setAdminView("day"); }} />}
    </>}
  </div>;

  return <div className={`flex min-w-0 flex-col overflow-hidden ${draftPreparation ? "h-[calc(100dvh-12rem)] min-h-96 md:h-[calc(100dvh-6rem-var(--host-top,0px))]" : "h-[calc(100dvh-53px-var(--host-tabbar))] md:h-[calc(100dvh-var(--host-top,0px))]"}`}>
    {airy ? <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
      {left}
      <HostSidePanel persistent title={dayHeading(selectedDate)} open={sheet} onClose={closeSheet} blocked={lockReason}>
        <HostCalendarDayPanel day={selectedDate} ready={visibleData !== null} failed={phase !== null && phase.key === activeKey && phase.kind === "failed"} items={dayItems} selected={selectedItem} warnedIds={warnedIds} data={visibleData}
          locked={locked} showAdd={showAdd} addNote={addNote} canAdd={canAdd} feedback={panelFeedback}
          google={gState ? { line: gState.line, dot: gState.dot, disabled: locked, onOpen: openGoogle } : null} onPick={chooseOccurrence} onAdd={(anchor) => openAdd(selectedDate, anchor)}
          detail={{
            editResetKey: occurrenceEditResetKey, providerId, productEditBase, canOpenBookings, canOpenProduct: canOpenProduct && visibleData?.scope === "MEMBER",
            dataFresh: dataFresh && visibleData !== null, saving, pending: pendingCommand !== null, anchorsBusy: airbnbBusy, channelState: channels,
            salesChange: salesChange !== null && salesChange.id === selectedItem?.id ? salesChange : null,
            onCommand: (command, date) => void mutate(command, date),
            onSales: (desired, undo = false) => { if (selectedItem) changeSales(selectedItem, desired, undo); },
            onAirbnbBusy: setAirbnbBusy, onReloadChannels: () => setChannelReload((count) => count + 1),
          }} />
      </HostSidePanel>
    </div> : left}
    {dialog?.kind === "add" && data ? <HostCalendarAddSheet data={data} today={today} startDate={dialog.day} startTime={dialog.time} initialProduct={addDefaultProduct}
      anchor={dialog.trigger} nearSlot={Boolean(dialog.time)} canEdit={editable} saving={saving} blocked={blocked} feedback={errorBlock} onClose={closeDialog}
      onSubmit={(command, date) => void mutate(command, date)} /> : null}
    {dialog?.kind === "occurrence" && data ? <HostCalendarOccurrenceSheet item={dialog.item} data={data} providerId={providerId} productEditBase={productEditBase}
      draftPreparation={draftPreparation} canOpenBookings={canOpenBookings} canOpenProduct={canOpenProduct && data.scope === "MEMBER"}
      dataFresh={dataFresh && Boolean(visibleData?.occurrences.some((item) => item.id === dialog.item.id))} saving={saving}
      pending={pendingCommand !== null} anchorsBusy={airbnbBusy} channelState={channels} salesChange={salesChange}
      feedback={<>{errorBlock}{notice?.includes("更新できません") ? noticeBlock : null}</>}
      anchor={dialog.anchor} onCommand={(command, date) => void mutate(command, date)} onClose={closeDialog} onAirbnbBusy={setAirbnbBusy}
      onSales={(desired, undo = false) => changeSales(dialog.item, desired, undo)} /> : null}
    {dialog?.kind === "google" && google && gState ? <HostCalendarGoogleSheet google={google} state={gState} providerId={providerId} anchor={dialog.anchor} disabled={blocked || !dataFresh}
      saving={saving} feedback={<>{noticeBlock}{errorBlock}</>} onClose={closeDialog} onSync={() => void mutateGoogle("sync")}
      onDisconnect={() => mutateGoogle("disconnect")} onPickerSync={refresh} /> : null}
    {leaveGuard.asking ? <HostLeaveDialog mode={leaveMode ?? "unknown"} requestKey={leaveGuard.requestKey} onStay={leaveGuard.stay} onLeave={leaveGuard.leave} /> : null}
  </div>;
}
