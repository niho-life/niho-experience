"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HostGoogleSync } from "@/host/calendar";
import { SELECT, FIELD_DISABLED } from "./fields";
import { consoleButtonClass } from "./host-ui";
import { DISABLED } from "./editor-parts";

interface BusyCalendarSnapshot {
  selectedCalendarId: string;
  calendars: readonly { id: string; name: string; primary: boolean }[];
}

interface SaveCommand {
  readonly calendarId: string;
  readonly expectedCalendarId: string;
  readonly commandId: string;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "カレンダーの設定を読み込めませんでした。時間をおいて、もう一度お試しください。";
}

async function requestSnapshot(providerId: string): Promise<BusyCalendarSnapshot> {
  const query = new URLSearchParams({ providerId });
  const response = await fetch(`/host/calendar/google/busy-calendar?${query}`, { cache: "no-store" });
  if (!response.ok) throw new Error("カレンダーの候補を読み込めませんでした。時間をおいて、もう一度お試しください。");
  const value = await response.json() as BusyCalendarSnapshot;
  if (typeof value.selectedCalendarId !== "string" || !Array.isArray(value.calendars)) throw new Error("Google カレンダーの設定を読み込めませんでした。");
  return value;
}

export function HostGoogleBusyCalendarPicker({ providerId, onSyncResult, onPendingChange }: { providerId: string; onSyncResult?: (sync: HostGoogleSync) => void; onPendingChange?: (pending: boolean) => void }) {
  const [snapshot, setSnapshot] = useState<BusyCalendarSnapshot | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [hasRetry, setHasRetry] = useState(false);
  const retryCommand = useRef<SaveCommand | null>(null);
  useEffect(() => { onPendingChange?.(pending || hasRetry); }, [hasRetry, onPendingChange, pending]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const value = await requestSnapshot(providerId);
      setSnapshot(value);
      setSelectedId(value.selectedCalendarId);
      retryCommand.current = null;
      setHasRetry(false);
      setNotice(null);
    } catch (error) {
      setSnapshot(null);
      setNotice({ tone: "error", text: errorText(error) });
    } finally {
      setLoading(false);
    }
  }, [providerId]);

  useEffect(() => {
    let current = true;
    void requestSnapshot(providerId).then((value) => {
      if (!current) return;
      setSnapshot(value);
      setSelectedId(value.selectedCalendarId);
      retryCommand.current = null;
      setHasRetry(false);
      setNotice(null);
    }).catch((error: unknown) => {
      if (!current) return;
      setSnapshot(null);
      setNotice({ tone: "error", text: errorText(error) });
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [providerId]);

  const save = async () => {
    if (!snapshot || !selectedId || selectedId === snapshot.selectedCalendarId) return;
    const command = retryCommand.current ?? {
      calendarId: selectedId,
      expectedCalendarId: snapshot.selectedCalendarId,
      commandId: crypto.randomUUID(),
    };
    retryCommand.current = command;
    setHasRetry(true);
    setPending(true);
    setNotice(null);
    try {
      const response = await fetch("/host/calendar/google/busy-calendar", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ providerId, ...command }),
      });
      if (response.status === 409) {
        retryCommand.current = null;
        setHasRetry(false);
        await reload();
        setNotice({ tone: "error", text: "カレンダーの候補か選択が更新されています。最新の一覧から選び直してください。" });
        return;
      }
      if (!response.ok) throw new Error("選択を保存できませんでした。再試行できます。");
      const result = await response.json() as { selectedCalendarId: string; syncFresh: boolean; lastCheckedAt: string | null };
      retryCommand.current = null;
      setHasRetry(false);
      setSnapshot({ ...snapshot, selectedCalendarId: result.selectedCalendarId });
      setSelectedId(result.selectedCalendarId);
      onSyncResult?.({ lastCheckedAt: result.lastCheckedAt, failing: !result.syncFresh });
      setNotice({
        tone: result.syncFresh ? "success" : "error",
        text: result.syncFresh
          ? "空き確認用のカレンダーを保存し、予定を確認しました。"
          : "選択を保存しました。Google の予定を確認できないため、新しい予約を止めています。",
      });
    } catch (error) {
      // Keep the same command ID so a retry can safely resolve an uncertain response.
      setNotice({ tone: "error", text: errorText(error) });
    } finally {
      setPending(false);
    }
  };

  const currentUnavailable = snapshot !== null && !snapshot.calendars.some((calendar) => calendar.id === snapshot.selectedCalendarId);
  return (
    <div className="flex flex-col items-start gap-2 md:max-w-[520px]">
      <p id="settings-calendar-busy-calendar-help" className="text-ink-soft">
        選んだカレンダーの予定を空き確認に使います。予定がある時間は新しい予約を受け付けません。
      </p>
      {snapshot ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            id="settings-calendar-busy-calendar"
            aria-describedby="settings-calendar-busy-calendar-help"
            value={selectedId}
            disabled={pending}
            onChange={(event) => {
              retryCommand.current = null;
              setHasRetry(false);
              setSelectedId(event.currentTarget.value);
              setNotice(null);
            }}
            className={`${SELECT} ${FIELD_DISABLED}`}
          >
            {currentUnavailable ? <option value={snapshot.selectedCalendarId}>現在の選択（一覧から利用できません）</option> : null}
            {snapshot.calendars.map((calendar) => (
              <option key={calendar.id} value={calendar.id}>{calendar.name}{calendar.primary ? "（メイン）" : ""}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={pending || !selectedId || selectedId === snapshot.selectedCalendarId}
            onClick={() => void save()}
            className={consoleButtonClass("secondary", "sm", DISABLED)}
          >
            {pending ? "保存中…" : hasRetry ? "もう一度保存" : "保存する"}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-ink-soft">{loading ? "カレンダーを読み込んでいます…" : "カレンダーを表示できません。"}</p>
          {!loading ? <button type="button" onClick={() => void reload()} className={consoleButtonClass("secondary", "sm")}>再読み込み</button> : null}
        </div>
      )}
      {notice ? <p role="status" aria-live="polite" className={notice.tone === "error" ? "text-[0.78125rem] leading-normal font-bold text-warn" : "text-[0.78125rem] leading-normal text-ink-soft"}>{notice.text}</p> : null}
    </div>
  );
}
