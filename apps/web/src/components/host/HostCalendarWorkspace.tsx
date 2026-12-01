"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HostCalendarData } from "@/experience/calendar-contract";
import { addDays, todayInTokyo, weekDays, weekStart } from "./calendar-ui";
import { HostCalendarAddSheet } from "./HostCalendarAddSheet";
import { useHostChannelStatuses } from "./HostCalendarChannels";
import { HostCalendarGoogleBanner, HostCalendarGoogleSheet } from "./HostCalendarGoogleSheet";
import { HostCalendarHeader, type CalendarView } from "./HostCalendarHeader";
import { HostCalendarOccurrenceSheet, type SalesChange } from "./HostCalendarOccurrenceSheet";
import { HostWeekCalendar } from "./HostWeekCalendar";

type Occurrence = HostCalendarData["occurrences"][number];
type DialogState =
  | { kind: "add"; day: string; time?: string; trigger: HTMLElement }
  | { kind: "occurrence"; item: Occurrence; anchor: HTMLElement }
  | { kind: "google"; anchor: HTMLElement };
type PendingCalendarCommand = {
  readonly request: Record<string, unknown>;
  readonly focusDate?: string;
  readonly sales?: SalesChange;
};
type MutationError = { readonly message: string; readonly retryCommand?: boolean; readonly reread?: boolean; readonly reauth?: boolean };

function ErrorMessage({ error, onRetry, onReread }: { error: MutationError; onRetry: () => void; onReread: () => void }) {
  return <div role="alert" className="mb-2 flex flex-wrap items-center gap-x-2 rounded-xl bg-danger-pale px-3 py-2 text-body  text-danger">
    <span>{error.message}</span>
    {error.reauth ? <a href="/host" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">ログイン</a> : null}
    {error.retryCommand ? <button type="button" onClick={onRetry} className="min-h-11 underline underline-offset-4">同じ内容で再送</button> : null}
    {error.reread ? <button type="button" onClick={onReread} className="min-h-11 underline underline-offset-4">再読込</button> : null}
  </div>;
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
  const [today] = useState(todayInTokyo);
  const [selectedDate, setSelectedDate] = useState(today);
  const [view, setView] = useState<CalendarView>("week");
  const [selectedProducts, setSelectedProducts] = useState<readonly string[] | null>(null);
  const [snapshot, setSnapshot] = useState<{ week: string; data: HostCalendarData } | null>(null);
  const [dataFresh, setDataFresh] = useState(false);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<MutationError | null>(null);
  const [saving, setSaving] = useState(false);
  const [airbnbBusy, setAirbnbBusy] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [pendingCommand, setPendingCommand] = useState<PendingCalendarCommand | null>(null);
  const [salesChange, setSalesChange] = useState<SalesChange | null>(null);
  const requestSequence = useRef(0);
  const initialExperiencePending = useRef(true);
  const refreshWasSave = useRef<string | null>(null);
  const savingRef = useRef(false);
  const activeWeek = weekStart(selectedDate);
  const days = useMemo(() => weekDays(activeWeek), [activeWeek]);
  const toDate = days[6]!;
  const data = snapshot?.data ?? null;
  const channelSnapshot = useHostChannelStatuses(providerId, `${activeWeek}:${nonce}`, !draftPreparation);
  const channels = useMemo(() => channelSnapshot.kind === "disabled" ? channelSnapshot
    : !dataFresh || saving || pendingCommand ? { kind: "loading" as const } : channelSnapshot, [channelSnapshot, dataFresh, pendingCommand, saving]);
  const warnedIds = useMemo(() => new Set(channels.kind === "ready" ?
    channels.channels.filter((item) => item.label === "ERROR" || item.label === "HELD").map((item) => item.occurrenceId) : []), [channels]);
  const invalidateData = useCallback(() => {
    requestSequence.current += 1;
    setDataFresh(false);
    setLoading(true);
    setReadError(null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const sequence = ++requestSequence.current;
    const current = () => !controller.signal.aborted && sequence === requestSequence.current;
    const url = new URL(apiPath, location.origin);
    url.search = new URLSearchParams({ providerId, fromDate: activeWeek, toDate }).toString();
    void fetch(url, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(response.status === 503 ? "カレンダーを準備しています。" : "カレンダーを読み込めませんでした。");
        return response.json() as Promise<HostCalendarData>;
      })
      .then((result) => {
        if (!current()) return;
        setSnapshot({ week: activeWeek, data: result });
        setDataFresh(true);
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
        if (refreshWasSave.current) { setNotice("保存済み・表示を更新できません"); refreshWasSave.current = null; }
        else setReadError(error instanceof Error ? error.message : "読み込みに失敗しました。");
      })
      .finally(() => { if (current()) setLoading(false); });
    return () => controller.abort();
  }, [activeWeek, apiPath, initialExperienceId, nonce, providerId, toDate]);

  const selectDate = (date: string) => {
    if (weekStart(date) !== activeWeek) invalidateData();
    setSelectedDate(date);
  };
  const move = (direction: -1 | 1) => selectDate(addDays(selectedDate, direction * (view === "week" ? 7 : 1)));
  const refresh = useCallback(() => {
    invalidateData();
    setNonce((value) => value + 1);
  }, [invalidateData]);
  const refreshAfterSave = (message: string | null, focusDate?: string) => {
    refreshWasSave.current = message;
    if (focusDate && weekStart(focusDate) !== activeWeek) {
      selectDate(focusDate);
      return;
    }
    if (focusDate) setSelectedDate(focusDate);
    refresh();
  };
  const reread = () => { setMutationError(null); refresh(); };
  const editable = dataFresh && Boolean(data?.canEdit && !data.preview);
  const blocked = saving || pendingCommand !== null;
  const canAdd = !blocked && editable && Boolean(data?.experiences.length);
  const google = !draftPreparation && data?.scope === "MEMBER" ? data.google : null;

  const mutate = async (body?: Record<string, unknown>, focusDate?: string, sales?: SalesChange) => {
    if (savingRef.current || (!pendingCommand && (!body || !editable))) return;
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
        if (retrying && response.status >= 400 && response.status < 500) {
          setMutationError({ message: "保存結果を確認できません。ログインと権限を確認してください。", retryCommand: true, reauth: response.status === 401 || response.status === 403 });
        } else if (response.status === 409) {
          setPendingCommand(null);
          invalidateData();
          setMutationError({ message: "別の変更が保存されました。入力は残っています。", reread: true });
        } else if (response.status >= 400 && response.status < 500) {
          setPendingCommand(null);
          setMutationError({ message: response.status === 403 ? "このカレンダーは変更できません。" : "入力を確認してください。" });
        } else {
          setMutationError({ message: "保存結果を確認できません。", retryCommand: true });
        }
        return;
      }
      setPendingCommand(null);
      if (command.sales) {
        const change = command.sales;
        setSalesChange(change);
        setDialog((current) => current?.kind === "occurrence" ? {
          ...current,
          item: { ...current.item, status: change.desired, availabilityReason: change.desired === "CLOSED" ? "MANUALLY_CLOSED" : current.item.availabilityReason },
        } : current);
        refreshAfterSave(change.desired === "CLOSED" ? "受付を休止しました" : "受付を再開しました");
      } else {
        setDialog(null);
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
    if (savingRef.current || !dataFresh || !google?.canManage) return false;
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
      setMutationError({ message: error instanceof Error ? error.message : "更新に失敗しました。" });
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
  const openOccurrence = (item: Occurrence, anchor: HTMLElement) => {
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
  const selectDay = (day: string) => { selectDate(day); setView("day"); };
  const noticeContent = notice ? <div role="status" className="my-1 flex flex-wrap items-center gap-2 rounded-xl bg-leaf-pale px-3 py-1.5 text-body  text-moss">
    <span>{notice}</span>{notice.includes("更新できません") ? <button type="button" onClick={reread} className="min-h-11 underline underline-offset-4">再読込</button> : null}
  </div> : null;
  const dialogFeedback = mutationError ? <ErrorMessage error={mutationError} onRetry={() => void mutate()} onReread={reread} />
    : readError ? <ErrorMessage error={{ message: readError, reread: true }} onRetry={() => undefined} onReread={reread} /> : null;
  const visibleData = snapshot?.week === activeWeek && (dataFresh || !readError || dialog !== null) ? snapshot.data : null;
  const occurrences = useMemo(() => visibleData?.occurrences.filter((item) => selectedProducts === null || selectedProducts.includes(item.experienceId)) ?? [], [selectedProducts, visibleData]);
  const productIndexes = useMemo(() => new Map((data?.experiences ?? []).map((item, index) => [item.id, index])), [data]);
  const addDefaultProduct = data?.experiences.find(({ id }) => selectedProducts === null || selectedProducts.includes(id))?.id
    ?? data?.experiences[0]?.id ?? "";

  return <div className={`flex min-w-0 flex-col overflow-hidden ${draftPreparation ? "h-[calc(100dvh-12rem)] min-h-96 md:h-[calc(100dvh-6rem-var(--host-top,0px))]" : "h-[calc(100dvh-53px-var(--host-tabbar))] md:h-[calc(100dvh-var(--host-top,0px))]"}`}>
    <HostCalendarHeader title={draftPreparation ? "代理登録の開催枠" : "カレンダー"} apiPath={apiPath} providerId={providerId}
      data={data} view={view} days={days} day={selectedDate} today={today} google={google} canAdd={canAdd}
      selectedProducts={selectedProducts} onFilter={setSelectedProducts} onView={setView} onMove={move} onDate={selectDate}
      onGoogle={(anchor) => { setMutationError(null); setDialog({ kind: "google", anchor }); }}
      onAdd={(anchor) => openAdd(selectedDate, anchor)} />
    {draftPreparation ? <div className="shrink-0 px-2 py-2 md:px-5">
      <p className="rounded-xl bg-sand px-3 py-2 text-body text-muted">非公開下書きの開催枠と定員を準備します。公開・停止・既存枠の販売操作はOWNER本人の通常画面で行います。</p>
      {initialExperienceId ? <Link href={`${productEditBase}/${encodeURIComponent(initialExperienceId)}`} className="inline-flex min-h-11 items-center text-action-sm  underline underline-offset-4">商品編集へ戻る</Link> : null}
    </div> : null}
    {pageNotices.map((message) => <p key={message} role="alert" className="mx-2 my-1 shrink-0 rounded-xl bg-warn-pale px-3 py-2 text-body text-warn md:mx-5">{message}</p>)}
    {google ? <HostCalendarGoogleBanner google={google} providerId={providerId} disabled={blocked || !dataFresh} onSync={() => void mutateGoogle("sync")} /> : null}
    {channels.kind === "error" ? <p role="alert" className="mx-2 my-1 shrink-0 rounded-xl bg-warn-pale px-3 py-2 text-body  text-warn md:mx-5">掲載先を確認できません</p> : null}
    {dialog === null && (noticeContent || dialogFeedback) ? <div className="shrink-0 px-2 md:px-5">{noticeContent}{dialogFeedback}</div> : null}
    {loading && !visibleData ? <p role="status" className="mt-8 text-center text-muted">読み込んでいます…</p> : null}
    <HostWeekCalendar key={activeWeek} days={days} selectedDay={selectedDate} today={today} view={view} occurrences={occurrences}
      busyIntervals={!draftPreparation && visibleData?.scope === "MEMBER" ? visibleData.busyIntervals : []} productIndexes={productIndexes} warnedIds={warnedIds}
      showAdd={Boolean(visibleData?.canEdit && !visibleData.preview && visibleData.experiences.length)} canAdd={canAdd} onOpen={openOccurrence} onAdd={(day, time, anchor) => openAdd(day, anchor, time)} onMove={move} onSelectDay={selectDay} />
    {dialog?.kind === "add" && data ? <HostCalendarAddSheet data={data} today={today} startDate={dialog.day} startTime={dialog.time} initialProduct={addDefaultProduct}
      anchor={dialog.trigger} nearSlot={Boolean(dialog.time)} canEdit={editable} saving={saving} blocked={blocked} feedback={dialogFeedback} onClose={closeDialog}
      onSubmit={(command, date) => void mutate(command, date)} /> : null}
    {dialog?.kind === "occurrence" && data ? <HostCalendarOccurrenceSheet item={dialog.item} data={data} providerId={providerId} productEditBase={productEditBase}
      draftPreparation={draftPreparation} canOpenBookings={canOpenBookings} canOpenProduct={canOpenProduct && data.scope === "MEMBER"}
      dataFresh={dataFresh && Boolean(visibleData?.occurrences.some((item) => item.id === dialog.item.id))} saving={saving}
      pending={pendingCommand !== null} anchorsBusy={airbnbBusy} channelState={channels} salesChange={salesChange}
      feedback={<>{dialogFeedback}{notice?.includes("更新できません") ? noticeContent : null}</>}
      anchor={dialog.anchor} onCommand={(command, date) => void mutate(command, date)} onClose={closeDialog} onAirbnbBusy={setAirbnbBusy}
      onSales={(desired, undo = false) => void mutate({
        action: "setSalesState", occurrenceId: dialog.item.id, expectedVersion: dialog.item.salesStateVersion ?? null, desiredState: desired,
      }, undefined, { previous: dialog.item.status === "CLOSED" ? "CLOSED" : "OPEN", desired, undo })} /> : null}
    {dialog?.kind === "google" && google ? <HostCalendarGoogleSheet google={google} providerId={providerId} anchor={dialog.anchor} disabled={blocked || !dataFresh}
      saving={saving} feedback={<>{noticeContent}{dialogFeedback}</>} onClose={closeDialog} onSync={() => void mutateGoogle("sync")}
      onDisconnect={() => mutateGoogle("disconnect")} onPickerSync={refresh} /> : null}
  </div>;
}
