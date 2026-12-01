"use client";

import { useState } from "react";
import { saveNotificationSettings } from "@/host/actions";
import { createNotificationSwitches, type NotificationSwitchState } from "@/host/notification-switches";
import type { NotificationRow } from "@/host/notifications";

/** 通知設定's switches, each saved by itself when pressed (#868): the logic is `createNotificationSwitches`; this gives it a component's state. */
export function useHostNotificationSwitches(input: { providerId: string; initialRows: readonly NotificationRow[]; source: string }) {
  const [state, setState] = useState<NotificationSwitchState>({ rows: input.initialRows, error: null, status: null });
  const [switches] = useState(() => createNotificationSwitches({
    initialRows: input.initialRows,
    source: input.source,
    save: (key, enabled) => saveNotificationSettings({ providerId: input.providerId, changes: { [key]: enabled } }),
    onChange: setState,
  }));
  return { ...state, toggle: switches.toggle, saving: state.status === "saving" };
}
