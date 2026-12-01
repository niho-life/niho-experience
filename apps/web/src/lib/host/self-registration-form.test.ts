import { describe, expect, it } from "vitest";
import {
  missingRegistrationFields,
  parseRegistrationDraft,
  REGISTRATION_EMAIL_MAX,
  REGISTRATION_MISSING_TEXT,
  REGISTRATION_NAME_MAX,
  registrationErrorCodeOrNull,
  registrationErrorMessage,
  serializeRegistrationDraft,
} from "./self-registration-form";

describe("足りないものを名指しする（#890）", () => {
  it("足りない欄だけを、画面の上から順に返す。空白だけは入っていないものとする", () => {
    expect(missingRegistrationFields({ name: "", email: "", agreed: false })).toEqual(["name", "email", "terms"]);
    expect(missingRegistrationFields({ name: "  ", email: "yuki@example.test", agreed: true })).toEqual(["name"]);
    expect(missingRegistrationFields({ name: "森 ゆき", email: " ", agreed: true })).toEqual(["email"]);
    expect(missingRegistrationFields({ name: "森 ゆき", email: "yuki@example.test", agreed: false })).toEqual(["terms"]);
    expect(missingRegistrationFields({ name: "森 ゆき", email: "yuki@example.test", agreed: true })).toEqual([]);
  });

  it("文は、何を入れるかを名指しする（「必要です」だけで済ませない）", () => {
    expect(REGISTRATION_MISSING_TEXT.name).toContain("載せる名前");
    expect(REGISTRATION_MISSING_TEXT.email).toContain("連絡用メールアドレス");
    expect(REGISTRATION_MISSING_TEXT.terms).toContain("ホスト規約");
  });
});

describe("規約が新しくなったときと、時間切れ（#890）", () => {
  it("規約の更新は専用の文で、読み直して、もう一度同意することと、入力が残っていることを言う", () => {
    const text = registrationErrorMessage("TERMS_CHANGED");
    expect(text).toContain("ホスト規約が新しくなりました");
    expect(text).toContain("もう一度同意");
    expect(text).toContain("入力はこのタブに残っています");
    expect(registrationErrorCodeOrNull("TERMS_CHANGED")).toBe("TERMS_CHANGED");
    // 版の文字列を見せない。
    expect(text).not.toMatch(/host-registration-\d/);
  });

  it("時間切れは、何も登録されていないことと、ログインし直すと入力が戻ることを言う", () => {
    const text = registrationErrorMessage("REGISTRATION_EXPIRED");
    expect(text).toContain("30 分");
    expect(text).toContain("何も登録されていません");
    expect(text).toContain("入力した内容がそのまま戻ります");
  });
});

describe("入力をこのタブに残す（#890）", () => {
  const draft = { kind: "PERSON" as const, name: "森 ゆき", email: "yuki@example.test", account: "n.0123456789abcdef0123456789abcdef" };

  it("書いて読み戻すと、同じアカウントのものだけ戻る。規約への同意は残さない", () => {
    const raw = serializeRegistrationDraft(draft);
    expect(raw).not.toBeNull();
    expect(raw).not.toMatch(/agree|terms|同意/i);
    expect(parseRegistrationDraft(raw, "n.0123456789abcdef0123456789abcdef")).toEqual(draft);
  });

  it("別のアカウントで続けた人に、前の人の入力を見せない", () => {
    expect(parseRegistrationDraft(serializeRegistrationDraft(draft), "n.ffffffffffffffffffffffffffffffff")).toBeNull();
  });

  it("何も書いていないものは残さない", () => {
    expect(serializeRegistrationDraft({ ...draft, name: "  ", email: "" })).toBeNull();
  });

  it("壊れたもの・形や長さが違うもの・無いものは使わない", () => {
    expect(parseRegistrationDraft(null, "森 ゆき")).toBeNull();
    expect(parseRegistrationDraft("not json", "森 ゆき")).toBeNull();
    expect(parseRegistrationDraft("[]", "森 ゆき")).toBeNull();
    expect(parseRegistrationDraft(JSON.stringify({ v: 1, k: "PERSON", n: "a", m: "", a: "森 ゆき" }), "森 ゆき")).toBeNull();
    expect(parseRegistrationDraft(JSON.stringify({ v: 2, k: "OTHER", n: "a", m: "", a: "森 ゆき" }), "森 ゆき")).toBeNull();
    expect(parseRegistrationDraft(JSON.stringify({ v: 2, k: "PERSON", n: "あ".repeat(REGISTRATION_NAME_MAX + 1), m: "", a: "森 ゆき" }), "森 ゆき")).toBeNull();
    expect(parseRegistrationDraft(JSON.stringify({ v: 2, k: "PERSON", n: "a", m: "m".repeat(REGISTRATION_EMAIL_MAX + 1), a: "森 ゆき" }), "森 ゆき")).toBeNull();
  });
});
