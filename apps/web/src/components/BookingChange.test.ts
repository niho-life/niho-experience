import { describe, expect, it } from "vitest";
import { bookingChangeConfirmText } from "./BookingChange";

const dates = { from: "2026年11月5日（木）10:00（日本時間）", to: "2026年11月12日（木）10:00（日本時間）", deadline: "2026年11月11日（水）10:00（日本時間）" };

describe("the date change's confirmation (#865)", () => {
  it("keeps the guest's page as it was, in Japanese and in English", () => {
    expect(bookingChangeConfirmText({ ja: true, ...dates })).toBe(
      "ご予約を2026年11月5日（木）10:00（日本時間）から2026年11月12日（木）10:00（日本時間）に変更します。料金は変わりません。2026年11月11日（水）10:00（日本時間）まで無料でキャンセルできます。",
    );
    expect(bookingChangeConfirmText({ ja: false, ...dates })).toBe(
      "Your booking moves from 2026年11月5日（木）10:00（日本時間） to 2026年11月12日（木）10:00（日本時間）. The price doesn't change. You can cancel for free until 2026年11月11日（水）10:00（日本時間）.",
    );
    // The host's words never reach the guest's English page.
    expect(bookingChangeConfirmText({ ja: false, ...dates, host: { guest: "Emma Larsson", mailUndeliverable: false } })).not.toContain("Emma");
  });

  it("names the guest on the host's screen, and says the guest is told by email", () => {
    const text = bookingChangeConfirmText({ ja: true, ...dates, host: { guest: "Emma Larsson", mailUndeliverable: false } });
    expect(text).toContain("Emma Larssonさんの予約を2026年11月5日（木）10:00（日本時間）から2026年11月12日（木）10:00（日本時間）に変更します");
    expect(text).toContain("人数と料金は変わりません");
    expect(text).toContain("予約者が無料で取り消せるのは2026年11月11日（水）10:00（日本時間）までです");
    expect(text).toContain("Emma Larssonさんに、変更のお知らせがメールで届きます。");
    // Not the guest's own words.
    expect(text).not.toContain("ご予約を");
    expect(text).not.toContain("キャンセル");
  });

  it("says the guest is not told when their address was refused, and what to do instead", () => {
    const text = bookingChangeConfirmText({ ja: true, ...dates, host: { guest: "Emma Larsson", mailUndeliverable: true } });
    expect(text).toContain("メールアドレスには届かないため、変更のお知らせは送られません");
    expect(text).toContain("電話などでお伝えください");
    expect(text).not.toContain("メールで届きます");
  });
});
