import { describe, expect, it } from "vitest";
import { beginSellerCommand, mergeSellerDraft, pendingSellerCommandAfter, sellerCommandOutcome, sellerConflictMessage } from "./seller-disclosure-command";

const disclosure = {
  version: 1,
  method: "NATIVE",
  sellerKind: "PERSON",
  sellerDisplayName: "Synthetic Legal Seller",
  representativeName: null,
  publicAddress: "Synthetic public address",
  publicPhone: "046-000-0000",
  publicEmail: "public@example.test",
  externalUrl: null,
  consentVersion: "seller-public-disclosure-v1",
  consentedAtUtc: "2026-11-05T00:00:00.000Z",
  withdrawnAtUtc: null,
};
const input = {
  method: "NATIVE" as const, sellerKind: "PERSON" as const, sellerDisplayName: disclosure.sellerDisplayName,
  representativeName: null, publicAddress: disclosure.publicAddress, publicPhone: disclosure.publicPhone,
  publicEmail: disclosure.publicEmail, consentVersion: disclosure.consentVersion, accepted: true as const,
};

describe("seller disclosure client command", () => {
  it("reuses the exact command id and wire payload after an unknown result", () => {
    const first = beginSellerCommand(null, { expectedVersion: null, disclosure: input }, () => "11111111-1111-4111-8111-111111111111");
    const retry = beginSellerCommand(first.command, { expectedVersion: null, disclosure: { ...input, publicAddress: "Changed address" } }, () => "22222222-2222-4222-8222-222222222222");
    expect(first.created).toBe(true);
    expect(retry.created).toBe(false);
    expect(retry.command).toBe(first.command);
    expect(retry.command.serializedBody).toBe(first.command.serializedBody);
    expect(retry.command.serializedBody).toContain("11111111-1111-4111-8111-111111111111");
    expect(retry.command.serializedBody).not.toContain("Changed address");
  });

  it("requires a NATIVE row to confirm a save", () => {
    const old = { ...disclosure, method: "EXTERNAL", representativeName: null, publicAddress: null, publicPhone: null, publicEmail: null, externalUrl: "https://seller.example.test/legal" };
    expect(sellerCommandOutcome(200, { disclosure: old })).toEqual({ kind: "UNKNOWN" });
  });

  it("keeps malformed HTTP 200 results unresolved", () => {
    const pending = beginSellerCommand(null, { expectedVersion: null, disclosure: input }, () => "11111111-1111-4111-8111-111111111111").command;
    const incomplete = sellerCommandOutcome(200, {});
    expect(incomplete).toEqual({ kind: "UNKNOWN" });
    expect(pendingSellerCommandAfter(pending, incomplete)).toBe(pending);
    expect(sellerCommandOutcome(200, { disclosure: { ...disclosure, method: "UNKNOWN" } })).toEqual({ kind: "UNKNOWN" });
    expect(sellerCommandOutcome(200, { disclosure })).toEqual({ kind: "CONFIRMED", disclosure });
  });
});

describe("409: what the person typed is laid over the latest, field by field (#868)", () => {
  const base = { sellerKind: "BUSINESS", sellerDisplayName: "合同会社A", representativeName: "合成 花子", publicAddress: "鎌倉市 0-0-0", publicPhone: "0467-00-0000", publicEmail: "a@example.test" };

  it("keeps A's edit of the email and takes B's new address and phone, never writing the old ones over them", () => {
    const mine = { ...base, publicEmail: "new-a@example.test" };
    const theirs = { ...base, publicAddress: "鎌倉市 9-9-9", publicPhone: "0467-99-9999" };
    const merged = mergeSellerDraft(base, mine, theirs);
    expect(merged.draft).toEqual({ ...base, publicEmail: "new-a@example.test", publicAddress: "鎌倉市 9-9-9", publicPhone: "0467-99-9999" });
    expect(merged.conflicts).toEqual([]);
    expect([...merged.changedByOthers].sort()).toEqual(["publicAddress", "publicPhone"]);
  });

  it("asks when both changed the same field to different values, and the draft keeps the person's own until they choose", () => {
    const mine = { ...base, publicPhone: "0467-11-1111" };
    const theirs = { ...base, publicPhone: "0467-22-2222", publicAddress: "鎌倉市 9-9-9" };
    const merged = mergeSellerDraft(base, mine, theirs);
    expect(merged.conflicts).toEqual(["publicPhone"]);
    expect(merged.draft.publicPhone).toBe("0467-11-1111");
    expect(merged.draft.publicAddress).toBe("鎌倉市 9-9-9");
  });

  it("is no conflict when both made the same change, or only the person changed it", () => {
    const same = mergeSellerDraft(base, { ...base, publicEmail: "x@example.test" }, { ...base, publicEmail: "x@example.test" });
    expect(same.conflicts).toEqual([]);
    expect(same.draft.publicEmail).toBe("x@example.test");
    const onlyMine = mergeSellerDraft(base, { ...base, publicEmail: "x@example.test" }, base);
    expect(onlyMine.conflicts).toEqual([]);
    expect(onlyMine.changedByOthers).toEqual([]);
  });

  it("with nothing typed takes the whole latest, and for a first entry (nothing saved yet) keeps every field the person typed", () => {
    expect(mergeSellerDraft(base, base, { ...base, publicEmail: "b@example.test", publicPhone: "0467-33-3333" }).draft).toEqual({ ...base, publicEmail: "b@example.test", publicPhone: "0467-33-3333" });
    const empty = { sellerKind: "PERSON", sellerDisplayName: "名前", representativeName: "", publicAddress: "", publicPhone: "", publicEmail: "" };
    const typed = { ...empty, publicAddress: "鎌倉市 1-1-1", publicPhone: "0467-44-4444", publicEmail: "me@example.test" };
    const registered = { sellerKind: "BUSINESS", sellerDisplayName: "名前", representativeName: "責任者", publicAddress: "鎌倉市 2-2-2", publicPhone: "0467-44-4444", publicEmail: "other@example.test" };
    const merged = mergeSellerDraft(empty, typed, registered);
    expect(merged.draft.publicPhone).toBe("0467-44-4444");
    expect(merged.draft.publicEmail).toBe("me@example.test");
    expect([...merged.conflicts].sort()).toEqual(["publicAddress", "publicEmail"]);
    // The kind and the representative the other person registered stand: the first entry did not touch them.
    expect(merged.draft.sellerKind).toBe("BUSINESS");
    expect(merged.draft.representativeName).toBe("責任者");
  });

  it("tells only what is true: which fields others changed, what is kept, and what to choose", () => {
    expect(sellerConflictMessage({ first: false, changedByOthers: ["所在地", "電話番号"], conflicts: [] })).toBe("別の人が先に変えたため、最新の内容を読み込みました。あなたが入力した項目は残しています。別の人が変えた項目（所在地、電話番号）は、いまの値になっています。内容を確かめて、もう一度保存してください。");
    expect(sellerConflictMessage({ first: false, changedByOthers: [], conflicts: ["電話番号"] })).toContain("電話番号は、別の人も変えています。どちらにするか選んでから、保存してください。");
    const first = sellerConflictMessage({ first: true, changedByOthers: [], conflicts: ["所在地", "メールアドレス"] });
    expect(first).toContain("別の人が先にこの表示を登録しました。入力は残しています。");
    expect(first).toContain("所在地、メールアドレスは");
  });
});
