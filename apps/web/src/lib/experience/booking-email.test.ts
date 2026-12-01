import { describe, expect, it } from "vitest";
import { suggestEmailFix } from "./booking-email";

describe("メールアドレスの打ち間違いの提案（#884）", () => {
  it.each([
    ["emma@gmial.com", "emma@gmail.com"],
    ["emma@gmai.com", "emma@gmail.com"],
    ["emma@gmal.com", "emma@gmail.com"],
    ["emma@gmaill.com", "emma@gmail.com"],
    ["emma@yahooo.co.jp", "emma@yahoo.co.jp"],
    ["emma@hotmial.com", "emma@hotmail.com"],
    ["emma@iclod.com", "emma@icloud.com"],
    ["emma@outlok.com", "emma@outlook.com"],
    ["hanako@docmo.ne.jp", "hanako@docomo.ne.jp"],
    ["Emma.W+tag@GMIAL.COM", "Emma.W+tag@gmail.com"],
  ])("%s は %s を提案する（前の部分はそのまま）", (typed, fixed) => {
    expect(suggestEmailFix(typed)).toBe(fixed);
  });

  it("正しいアドレス・会社や学校のアドレス・実在する別のサービスは、何も言わない", () => {
    for (const email of ["emma@gmail.com", "hanako@yahoo.co.jp", "a@example.com", "taro@company.co.jp", "taro@u-tokyo.ac.jp", "x@mail.com", "x@email.com", "x@gmx.com", "x@proton.me", "x@ymail.com", "x@cloud.com", "x@icloud.com", "x@docomo.ne.jp"]) {
      expect(suggestEmailFix(email), email).toBeNull();
    }
  });

  it("1字違いに見える別の実在のドメインに、誤った提案を出さない（予約メールが他人に届くため）", () => {
    // 短いドメイン（au.com・me.com・msn.com・aol.com）に似た、実在のドメイン。
    for (const email of ["x@qq.com", "x@hp.com", "x@nec.com", "x@ae.com", "x@mee.com", "x@msb.com", "x@aal.com", "x@au.com", "x@me.com", "x@msn.com", "x@aol.com"]) {
      expect(suggestEmailFix(email), email).toBeNull();
    }
    // 終わり（TLD）だけが違うもの。
    for (const email of ["x@live.fr", "x@live.jp", "x@outlook.de", "x@outlook.jp", "x@outlook.fr", "x@gmail.con", "x@gmail.co", "x@yahoo.co.uk", "x@hotmail.fr", "x@hotmail.co.uk", "x@icloud.net", "x@docomo.ne.jpp"]) {
      expect(suggestEmailFix(email), email).toBeNull();
    }
  });

  it("2字以上違うものは提案しない", () => {
    for (const email of ["x@gmxl.com", "x@yahee.com", "x@hotmeel.com", "x@gnail1.com", "x@outlookk1.com", "x@iclouddd.com"]) {
      expect(suggestEmailFix(email), email).toBeNull();
    }
  });

  it("書きかけ・形が違うものは、提案しない（打っている途中で邪魔をしない）", () => {
    for (const email of ["", "emma", "emma@", "emma@g", "emma@gmail", "@gmail.com", "a@b@gmail.com", "emma@ gmial.com", "emma @gmial.com"]) {
      expect(suggestEmailFix(email), email).toBeNull();
    }
  });
});
