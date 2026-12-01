import { describe, expect, it } from "vitest";
import { createNotificationSwitches, type NotificationSwitchSave, type NotificationSwitchState } from "./notification-switches";
import { NOTIFICATIONS, notificationRows, type NotificationRow } from "./notifications";
import type { HostNotificationItem, HostNotificationKey } from "./types";

/** 通知設定's switches save one at a time, each carrying only its own key (#868). */
const items = (overrides: Partial<Record<HostNotificationKey, boolean>> = {}): HostNotificationItem[] =>
  NOTIFICATIONS.map(({ key, stoppable }) => ({ key, enabled: overrides[key] ?? true, locked: !stoppable }));
const initial = (overrides: Partial<Record<HostNotificationKey, boolean>> = {}): NotificationRow[] => notificationRows(items(overrides));
const enabled = (state: NotificationSwitchState, key: HostNotificationKey) => state.rows.find((row) => row.key === key)!.enabled;

/** A save the test answers by hand, in the order it likes. */
function manualSave() {
  const calls: { key: HostNotificationKey; enabled: boolean; answer: (result: Awaited<ReturnType<NotificationSwitchSave>>) => void }[] = [];
  const save: NotificationSwitchSave = (key, on) => new Promise((resolve) => { calls.push({ key, enabled: on, answer: resolve }); });
  return { save, calls };
}
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function make(source = "live", rows = initial()) {
  const manual = manualSave();
  const states: NotificationSwitchState[] = [];
  const switches = createNotificationSwitches({ initialRows: rows, source, save: manual.save, onChange: (state) => states.push(state) });
  return { ...manual, switches, states };
}

describe("a notification switch saves when it is pressed (#868)", () => {
  it("shows the press at once, sends only that notification, and takes the server's answer", async () => {
    const { switches, calls } = make();
    switches.toggle("NEW_REVIEW", false);
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(false);
    expect(switches.state().status).toBe("saving");
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ key: "NEW_REVIEW", enabled: false });
    calls[0]!.answer({ ok: true, items: items({ NEW_REVIEW: false }) });
    await flush();
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(false);
    expect(switches.state()).toMatchObject({ error: null, status: "saved" });
  });

  it("puts a switch back as it was when its save fails, and says which and why", async () => {
    const { switches, calls } = make();
    switches.toggle("GUEST_MESSAGE", false);
    await flush();
    calls[0]!.answer({ ok: false, message: "通知の設定はオーナーが変えられます" });
    await flush();
    expect(enabled(switches.state(), "GUEST_MESSAGE")).toBe(true);
    expect(switches.state().error).toBe("「予約前の質問・予約者からの連絡」を変えられませんでした。元に戻しました。通知の設定はオーナーが変えられます");
    expect(switches.state().status).toBeNull();
  });

  it("asks once more when the call itself failed (only the answer may be lost): if that goes through there is nothing to put back", async () => {
    let calls = 0;
    const switches = createNotificationSwitches({
      initialRows: initial(), source: "live", onChange: () => {},
      save: async () => { calls += 1; if (calls === 1) throw new Error("network"); return { ok: true as const, items: items({ NEW_REVIEW: false }) }; },
    });
    switches.toggle("NEW_REVIEW", false);
    await flush();
    expect(calls).toBe(2);
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(false);
    expect(switches.state()).toMatchObject({ error: null, status: "saved" });
  });

  it("says it does not know, and does not claim it put the switch back, when asking again fails too", async () => {
    const switches = createNotificationSwitches({ initialRows: initial(), source: "live", save: async () => { throw new Error("network"); }, onChange: () => {} });
    switches.toggle("NEW_REVIEW", false);
    await flush();
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(true);
    expect(switches.state().error).toContain("保存できたか確認できませんでした");
    expect(switches.state().error).not.toContain("元に戻しました");
    expect(switches.state().status).toBeNull();
  });

  it("clears a switch's failure when its next save goes through: the last press is what is saved", async () => {
    const { switches, calls } = make();
    switches.toggle("NEW_REVIEW", false);
    await flush();
    calls[0]!.answer({ ok: false, message: "もう一度お試しください" });
    await flush();
    expect(switches.state().error).toContain("新しいレビュー");
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(true);
    switches.toggle("NEW_REVIEW", false);
    await flush();
    expect(switches.state().error).toBeNull();
    calls[1]!.answer({ ok: true, items: items({ NEW_REVIEW: false }) });
    await flush();
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(false);
    expect(switches.state()).toMatchObject({ error: null, status: "saved" });
  });

  it("keeps the failure of one switch while another saves, and says saved only when none failed", async () => {
    const { switches, calls } = make();
    switches.toggle("GUEST_MESSAGE", false);
    switches.toggle("NEW_REVIEW", false);
    await flush();
    calls[0]!.answer({ ok: false, message: "もう一度お試しください" });
    await flush();
    calls[1]!.answer({ ok: true, items: items({ NEW_REVIEW: false }) });
    await flush();
    expect(switches.state().error).toContain("予約前の質問");
    expect(switches.state().status).toBeNull();
  });

  it("does not turn the other switch back when two are pressed in a row and the first answer comes first", async () => {
    const { switches, calls } = make();
    switches.toggle("GUEST_MESSAGE", false);
    switches.toggle("NEW_REVIEW", false);
    await flush();
    // Saves go one after another: only the first has been sent.
    expect(calls.map((call) => call.key)).toEqual(["GUEST_MESSAGE"]);
    // The first answer does not know of the second press yet: the screen still shows it off.
    calls[0]!.answer({ ok: true, items: items({ GUEST_MESSAGE: false }) });
    await flush();
    expect(enabled(switches.state(), "GUEST_MESSAGE")).toBe(false);
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(false);
    expect(calls.map((call) => call.key)).toEqual(["GUEST_MESSAGE", "NEW_REVIEW"]);
    calls[1]!.answer({ ok: true, items: items({ GUEST_MESSAGE: false, NEW_REVIEW: false }) });
    await flush();
    expect(switches.state().rows.filter((row) => !row.enabled && !row.locked).map((row) => row.key)).toEqual(["GUEST_MESSAGE", "NEW_REVIEW"]);
    expect(switches.state()).toMatchObject({ error: null, status: "saved" });
  });

  it("keeps the latest press of one switch when it is pressed again before the first answer", async () => {
    const { switches, calls } = make();
    switches.toggle("NEW_REVIEW", false);
    switches.toggle("NEW_REVIEW", true);
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(true);
    await flush();
    calls[0]!.answer({ ok: true, items: items({ NEW_REVIEW: false }) });
    await flush();
    // The first answer says off, but the person's last word is on, and it is still to be saved.
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(true);
    expect(calls.map((call) => [call.key, call.enabled])).toEqual([["NEW_REVIEW", false], ["NEW_REVIEW", true]]);
    calls[1]!.answer({ ok: true, items: items() });
    await flush();
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(true);
    expect(switches.state().status).toBe("saved");
  });

  it("shows what another device changed, and never rolls it back with a press of a different switch", async () => {
    const { switches, calls } = make();
    // Another device had already turned the summary off: this screen still shows it on until an answer says otherwise.
    switches.toggle("NEW_REVIEW", false);
    await flush();
    expect(calls[0]!.key).toBe("NEW_REVIEW");
    calls[0]!.answer({ ok: true, items: items({ NEW_REVIEW: false, DAY_BEFORE_SUMMARY: false }) });
    await flush();
    expect(enabled(switches.state(), "DAY_BEFORE_SUMMARY")).toBe(false);
    // The request carried one key only, so the other device's change was not sent back.
    expect(calls.every((call) => call.key === "NEW_REVIEW")).toBe(true);
  });

  it("is a failure of one press only: the switch pressed after it still saves", async () => {
    const { switches, calls } = make();
    switches.toggle("GUEST_MESSAGE", false);
    switches.toggle("NEW_REVIEW", false);
    await flush();
    calls[0]!.answer({ ok: false, message: "もう一度お試しください" });
    await flush();
    expect(enabled(switches.state(), "GUEST_MESSAGE")).toBe(true);
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(false);
    calls[1]!.answer({ ok: true, items: items({ NEW_REVIEW: false }) });
    await flush();
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(false);
    // The first press failed, so the error stays and no 保存しました is said.
    expect(switches.state().error).toContain("予約前の質問");
    expect(switches.state().status).toBeNull();
  });

  it("changes nothing for a notification that cannot be stopped, or where saving is not open", async () => {
    const live = make();
    live.switches.toggle("NEW_BOOKING", false);
    await flush();
    expect(live.calls).toHaveLength(0);
    expect(enabled(live.switches.state(), "NEW_BOOKING")).toBe(true);
    for (const source of ["preparing", "disabled", "forbidden", "error", "expired", "unavailable"]) {
      const closed = make(source);
      closed.switches.toggle("NEW_REVIEW", false);
      await flush();
      expect(closed.calls, source).toHaveLength(0);
      expect(enabled(closed.switches.state(), "NEW_REVIEW"), source).toBe(true);
    }
  });

  it("keeps the preview's changes on screen and sends nothing", async () => {
    const { switches, calls } = make("preview");
    switches.toggle("NEW_REVIEW", false);
    await flush();
    expect(calls).toHaveLength(0);
    expect(enabled(switches.state(), "NEW_REVIEW")).toBe(false);
    expect(switches.state().status).toBe("preview");
  });
});
