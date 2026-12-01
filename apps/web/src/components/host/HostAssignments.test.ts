import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AssignmentOccurrence, HostAssignmentList } from "@niho-experience/experience-store";
import { ASSIGNMENT_ACTION_LABEL, ASSIGNMENT_NOTE } from "@/host/assignments";
import { HostAssignmentDetail, HostAssignments, ReleaseDialog } from "./HostAssignments";

vi.mock("@/host/actions", () => ({ claimAssignment: vi.fn(), declineAssignment: vi.fn(), loadAssignmentHistory: vi.fn(), releaseAssignment: vi.fn() }));

const item = (patch: Partial<AssignmentOccurrence> = {}): AssignmentOccurrence => ({
  providerId: "sample-provider", occurrenceId: "occ-1", productId: "p", ruleId: "r", localDate: "2026-12-05", localStartTime: "18:00", experienceTitle: "Kamakura Community Dinner with Locals",
  status: "OPEN", assignedToMe: false, declinedByMe: false, bookingCount: 2, participants: 4, firstRequestedAtUtc: "2026-12-01T01:00:00.000Z", agreedFeeYen: null, ...patch,
}) as AssignmentOccurrence;
const render = (element: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(element).replace(/<!-- -->/g, "");
const list = (patch: Partial<HostAssignmentList> = {}): HostAssignmentList => ({ open: [], mine: [], taken: [], ...patch }) as HostAssignmentList;

describe("この回の案内役 (#865)", () => {
  it("does not call it 担当, which is the glossary's word for the range of experiences a member handles", () => {
    const html = render(createElement(HostAssignments, { providerId: "sample-provider", list: list({ open: [item()], mine: [item({ occurrenceId: "occ-2", status: "ASSIGNED", assignedToMe: true })] }), onList: () => undefined }));
    expect(html).toContain("この回の案内役");
    expect(html).toContain("募集中（1）");
    expect(html).toContain("あなたが案内役（1）");
    expect(html).toContain("案内役を外れる");
    expect(html).not.toContain("担当");
    expect(ASSIGNMENT_NOTE).not.toContain("担当");
    expect(ASSIGNMENT_ACTION_LABEL.RELEASE).toBe("案内役を外れた");
  });

  it("says so in the booking's detail too, for each state", () => {
    const detail = (kind: "OPEN" | "MINE" | "TAKEN") => render(createElement(HostAssignmentDetail, { providerId: "sample-provider", found: { kind, occurrence: item() }, onList: () => undefined }));
    expect(detail("MINE")).toContain("あなたが案内役です");
    expect(detail("TAKEN")).toContain("案内役が決まっています（別のメンバー）");
    expect(detail("OPEN")).toContain("案内役を募集中です");
    for (const kind of ["OPEN", "MINE", "TAKEN"] as const) expect(detail(kind)).not.toContain("担当");
  });

  it("asks before stepping down with the session's day, time and experience, never with the browser's confirm", () => {
    const html = render(createElement(ReleaseDialog, { item: item({ assignedToMe: true }), onConfirm: () => undefined, onClose: () => undefined }));
    expect(html).toContain("案内役を外れますか？");
    expect(html).toContain("12月5日");
    expect(html).toContain("18:00");
    expect(html).toContain("Kamakura Community Dinner with Locals");
    expect(html).toContain("募集中に戻します。予約者の予約は変わりません。");
    // The default is the safe one: やめる, and the confirming button is its own.
    expect(html).toContain("やめる");
    expect(html).toContain('type="submit"');
  });
});
