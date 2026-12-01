import type { HostNotificationItem, HostNotificationKey } from "./types";
import { NOTIFICATION_SAVE_FAILED_TEXT, notificationRows, notificationRowsWithPending, notificationSwitchFailedText, type NotificationRow } from "./notifications";

/*
 * 通知設定's switches (#868): each one saves the moment it is pressed, and only that one. The request carries the single key that changed, and the
 * experience DB answers every notification as it is now. So two presses in a row, or a notification another device changed, never turn another
 * switch back: a press still on its way keeps its value on screen when an earlier answer comes, and everything else is shown as the server says.
 * The saves go one after another. A save that fails puts that switch back as it was (the last answer) and says which and why.
 * Plain logic with no React in it, so the order of presses and answers can be tested; `useHostNotificationSwitches` gives it a component.
 */

export type NotificationSwitchStatus = "saving" | "saved" | null;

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
  let queue: Promise<void> = Promise.resolve();
  let inFlight = 0;
  let error: string | null = null;
  let status: NotificationSwitchStatus = null;
  let current: NotificationSwitchState = { rows: options.initialRows, error, status };

  const publish = () => {
    current = { rows: notificationRowsWithPending(confirmed, pending), error, status };
    options.onChange(current);
  };

  const toggle = (key: HostNotificationKey, enabled: boolean) => {
    const row = current.rows.find((candidate) => candidate.key === key);
    if (!row || row.locked || (options.source !== "live" && options.source !== "preview")) return;
    error = null;
    if (options.source === "preview") {
      confirmed = confirmed.map((candidate) => (candidate.key === key ? { ...candidate, enabled } : candidate));
      publish();
      return;
    }
    pending.set(key, enabled);
    inFlight += 1;
    status = "saving";
    publish();
    queue = queue.then(async () => {
      let failure: string | null = null;
      try {
        const result = await options.save(key, enabled);
        if (result.ok) confirmed = notificationRows(result.items);
        else failure = result.message;
      } catch {
        failure = NOTIFICATION_SAVE_FAILED_TEXT;
      }
      // A later press of the same switch is still to be saved: its value is the one on screen. Otherwise this answer settles it.
      if (pending.get(key) === enabled) pending.delete(key);
      if (failure !== null) error = notificationSwitchFailedText(row.label, failure);
      inFlight -= 1;
      if (inFlight === 0) status = failure === null && error === null ? "saved" : null;
      publish();
    });
  };

  return { toggle, state: () => current };
}
