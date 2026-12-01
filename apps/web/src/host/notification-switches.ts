import type { HostNotificationItem, HostNotificationKey } from "./types";
import { notificationRows, notificationRowsWithPending, notificationSwitchFailedText, notificationSwitchUnknownText, type NotificationRow } from "./notifications";

/*
 * 通知設定's switches (#868): each one saves the moment it is pressed, and only that one. The request carries the single key that changed, and the
 * experience DB answers every notification as it is now. So two presses in a row, or a notification another device changed, never turn another
 * switch back: a press still on its way keeps its value on screen when an earlier answer comes, and everything else is shown as the server says.
 * The saves go one after another. A save that fails puts that switch back as it was (the last answer) and says which and why.
 * Plain logic with no React in it, so the order of presses and answers can be tested; `useHostNotificationSwitches` gives it a component.
 */

export type NotificationSwitchStatus = "saving" | "saved" | "preview" | null;

export interface NotificationSwitchState {
  readonly rows: readonly NotificationRow[];
  /** Which switch was put back, and why; null when nothing failed since the last press. */
  readonly error: string | null;
  readonly status: NotificationSwitchStatus;
}

export type NotificationSwitchSave = (key: HostNotificationKey, enabled: boolean) => Promise<{ ok: true; items: readonly HostNotificationItem[] } | { ok: false; message: string }>;

/**
 * `source` "preview" keeps a change on screen only (nothing is sent); "live" saves it; anything else (準備中, not the owner's) changes nothing.
 * `onChange` hears every new state.
 */
export function createNotificationSwitches(options: {
  initialRows: readonly NotificationRow[];
  source: string;
  save: NotificationSwitchSave;
  onChange: (state: NotificationSwitchState) => void;
}): { toggle: (key: HostNotificationKey, enabled: boolean) => void; state: () => NotificationSwitchState } {
  /** The rows as the last answer said them (or the page opened with): what a failed switch goes back to. */
  let confirmed: readonly NotificationRow[] = options.initialRows;
  /** What the person pressed and has not seen saved yet, by notification. */
  const pending = new Map<HostNotificationKey, boolean>();
  /** The newest press per switch; equal values can still be different operations. */
  const pendingOperation = new Map<HostNotificationKey, number>();
  let nextOperationId = 0;
  let queue: Promise<void> = Promise.resolve();
  let inFlight = 0;
  /** Why a switch was put back, by notification: a later save of the same switch that goes through clears it (the last press is what is saved). */
  const errors = new Map<HostNotificationKey, string>();
  let status: NotificationSwitchStatus = null;
  let current: NotificationSwitchState = { rows: options.initialRows, error: null, status };

  const publish = () => {
    current = { rows: notificationRowsWithPending(confirmed, pending), error: errors.values().next().value ?? null, status };
    options.onChange(current);
  };

  const toggle = (key: HostNotificationKey, enabled: boolean) => {
    const row = current.rows.find((candidate) => candidate.key === key);
    if (!row || row.locked || (options.source !== "live" && options.source !== "preview")) return;
    errors.delete(key);
    if (options.source === "preview") {
      confirmed = confirmed.map((candidate) => (candidate.key === key ? { ...candidate, enabled } : candidate));
      // Preview changes stay on this screen; say that clearly without implying they were saved.
      status = "preview";
      publish();
      return;
    }
    const operationId = ++nextOperationId;
    pending.set(key, enabled);
    pendingOperation.set(key, operationId);
    inFlight += 1;
    status = "saving";
    publish();
    queue = queue.then(async () => {
      // A call that threw may have gone through (only its answer was lost): the same change is sent once more (it sets a value, so it is safe to repeat),
      // and only if that fails too is the outcome unknown, and said so, rather than called "put back".
      const attempt = async () => {
        try { return await options.save(key, enabled); }
        catch { return null; }
      };
      let result = await attempt();
      let unknown = false;
      if (result === null) {
        result = await attempt();
        unknown = result === null;
      }
      let failure: string | null = null;
      if (result?.ok) confirmed = notificationRows(result.items);
      else failure = unknown ? notificationSwitchUnknownText(row.label) : notificationSwitchFailedText(row.label, result?.ok === false ? result.message : "");
      // Values can repeat (off → on → off), so only this switch's newest operation may settle its pending value or error.
      if (pendingOperation.get(key) === operationId) {
        pending.delete(key);
        pendingOperation.delete(key);
        if (failure !== null) errors.set(key, failure);
        else errors.delete(key);
      }
      inFlight -= 1;
      if (inFlight === 0) status = errors.size === 0 ? "saved" : null;
      publish();
    });
  };

  return { toggle, state: () => current };
}
