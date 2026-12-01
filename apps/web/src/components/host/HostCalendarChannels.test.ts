import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CHANNEL_NOTES, channelSummary, HostCalendarChannelDetails, type HostChannelState } from "./HostCalendarChannels";

describe("host calendar channel labels", () => {
  it("uses the authority label rather than an old observed value", () => {
    const pending = { kind: "ready", channels: [{ occurrenceId: "occurrence-a", site: "Synthetic OTA", desired: "CLOSED", label: "PENDING" }] } satisfies HostChannelState;
    expect(channelSummary(pending, "occurrence-a")).toEqual({ label: "反映待ち", tone: "wait" });
  });

  it("does not turn missing, unreadable, or disabled data into reflected success", () => {
    expect(channelSummary({ kind: "ready", channels: [] }, "occurrence-a")).toEqual({ label: "未確認", tone: "draft" });
    expect(channelSummary({ kind: "error" }, "occurrence-a")).toEqual({ label: "要確認", tone: "wait" });
    expect(channelSummary({ kind: "disabled" }, "occurrence-a")).toBeNull();
  });

  it("orders ERROR > UNVERIFIED > HELD > CHECKING > PENDING > SYNCED", () => {
    const row = (site: string, label: "SYNCED" | "PENDING" | "CHECKING" | "ERROR" | "UNVERIFIED" | "HELD") => ({ occurrenceId: "occurrence-a", site, desired: "OPEN" as const, label });
    const ready = (...labels: ("SYNCED" | "PENDING" | "CHECKING" | "ERROR" | "UNVERIFIED" | "HELD")[]): HostChannelState => ({ kind: "ready", channels: labels.map((label, index) => row(`Synthetic ${index}`, label)) });
    expect(channelSummary(ready("HELD"), "occurrence-a")).toEqual({ label: "保留中", tone: "wait" });
    expect(channelSummary(ready("SYNCED", "PENDING", "HELD"), "occurrence-a")).toEqual({ label: "保留中", tone: "wait" });
    expect(channelSummary(ready("HELD", "UNVERIFIED"), "occurrence-a")).toEqual({ label: "未確認", tone: "draft" });
    expect(channelSummary(ready("HELD", "UNVERIFIED", "ERROR"), "occurrence-a")).toEqual({ label: "要確認", tone: "wait" });
    expect(channelSummary(ready("SYNCED", "PENDING"), "occurrence-a")).toEqual({ label: "反映待ち", tone: "wait" });
    expect(channelSummary(ready("SYNCED", "PENDING", "CHECKING"), "occurrence-a")).toEqual({ label: "確認中", tone: "wait" });
    expect(channelSummary(ready("CHECKING", "HELD"), "occurrence-a")).toEqual({ label: "保留中", tone: "wait" });
    expect(channelSummary(ready("CHECKING", "UNVERIFIED"), "occurrence-a")).toEqual({ label: "未確認", tone: "draft" });
    expect(channelSummary(ready("CHECKING", "ERROR"), "occurrence-a")).toEqual({ label: "要確認", tone: "wait" });
  });

  it("shows reflected only when every returned label is SYNCED", () => {
    const synced = { kind: "ready", channels: [
      { occurrenceId: "occurrence-a", site: "Synthetic A", desired: "OPEN", label: "SYNCED" },
      { occurrenceId: "occurrence-a", site: "Synthetic B", desired: "OPEN", label: "SYNCED" },
    ] } satisfies HostChannelState;
    expect(channelSummary(synced, "occurrence-a")).toEqual({ label: "反映済み", tone: "ok" });
  });
});

type Label = "SYNCED" | "PENDING" | "CHECKING" | "ERROR" | "UNVERIFIED" | "HELD";
const ready = (...labels: Label[]): HostChannelState => ({ kind: "ready", channels: labels.map((label) => ({ occurrenceId: "occ", site: "Synthetic OTA", desired: "OPEN" as const, label })) });
const render = (state: HostChannelState, onReload?: () => void) => renderToStaticMarkup(createElement(HostCalendarChannelDetails, { state, occurrenceId: "occ", ...(onReload ? { onReload } : {}) }));

describe("掲載先の札と、そのあとの1行 (#866)", () => {
  it("says for every state what is happening and what to do, in words that match the pill", () => {
    for (const [label, pill] of [["SYNCED", "反映済み"], ["PENDING", "反映待ち"], ["CHECKING", "確認中"], ["UNVERIFIED", "未確認"], ["HELD", "保留中"], ["ERROR", "要確認"]] as const) {
      const html = render(ready(label));
      expect(html, label).toContain(pill);
      expect(html, label).toContain(CHANNEL_NOTES[label]);
    }
    // A state that passes by itself says there is nothing to do; one that may not says to read again or to ask.
    for (const label of ["PENDING", "CHECKING", "HELD"] as const) expect(CHANNEL_NOTES[label]).toContain("することはありません");
    expect(CHANNEL_NOTES.UNVERIFIED).toContain("読み直して");
    expect(CHANNEL_NOTES.ERROR).toContain("お問い合わせ");
    // 「反映済み」 is said only when it is.
    expect(render(ready("PENDING"))).not.toContain("反映済み");
  });

  it("offers 読み直す only where reading again is what can be done, and the contact only for 要確認", () => {
    const reload = () => undefined;
    for (const state of [ready("UNVERIFIED"), ready("ERROR"), { kind: "error" } as const, ready()]) expect(render(state, reload), JSON.stringify(state)).toContain("読み直す</button>");
    for (const state of [ready("SYNCED"), ready("PENDING"), ready("CHECKING"), ready("HELD")]) expect(render(state, reload), JSON.stringify(state)).not.toContain("読み直す</button>");
    expect(render(ready("ERROR"), reload)).toContain("NIHOに問い合わせ");
    expect(render(ready("UNVERIFIED"), reload)).not.toContain("NIHOに問い合わせ");
    // Without a way to read again (the admin's sheet) no button is made up.
    expect(render(ready("ERROR"))).not.toContain("読み直す</button>");
  });

  it("says a read that failed does not touch the booking, and keeps the pill the screen already had", () => {
    expect(render({ kind: "error" })).toContain("この回の受付には影響しません");
    expect(channelSummary({ kind: "error" })).toEqual({ label: "要確認", tone: "wait" });
    expect(channelSummary({ kind: "loading" })).toEqual({ label: "確認中", tone: "draft" });
    expect(channelSummary(ready(), "occ")).toEqual({ label: "未確認", tone: "draft" });
    expect(channelSummary({ kind: "disabled" })).toBeNull();
    expect(render({ kind: "disabled" })).toBe("");
    // The worst of several is the one that is said.
    expect(channelSummary(ready("SYNCED", "ERROR", "PENDING"), "occ")?.label).toBe("要確認");
  });
});
