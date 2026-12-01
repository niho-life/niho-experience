import { describe, expect, it } from "vitest";
import { suggestEmailFix } from "./booking-email";

describe("メールアドレスの打ち間違いの提案（#884）", () => {
  it.each([
    ["emma@gmial.com", "emma@gmail.com"],
    ["emma@gmai.com", "emma@gmail.com"],
    ["emma@gmail.con", "emma@gmail.com"],
    ["emma@gmail.co", "emma@gmail.com"],
    ["emma@gmal.com", "emma@gmail.com"],
    ["emma@yahooo.co.jp", "emma@yahoo.co.jp"],
    ["emma@hotmial.com", "emma@hotmail.com"],
    ["emma@iclod.com", "emma@icloud.com"],
    ["emma@outlok.com", "emma@outlook.com"],
    ["hanako@docomo.ne.jpp", "hanako@docomo.ne.jp"],
    ["Emma.W+tag@GMIAL.COM", "Emma.W+tag@gmail.com"],
  ])("%s は %s を提案する（前の部分はそのまま）", (typed, fixed) => {
    expect(suggestEmailFix(typed)).toBe(fixed);
  });

  it("正しいアドレス・会社や学校のアドレス・実在する別のサービスは、何も言わない", () => {
    for (const email of ["emma@gmail.com", "hanako@yahoo.co.jp", "a@example.com", "taro@company.co.jp", "taro@u-tokyo.ac.jp", "x@mail.com", "x@gmx.com", "x@proton.me", "x@icloud.com", "x@docomo.ne.jp"]) {
      expect(suggestEmailFix(email), email).toBeNull();
    }
  });

  it("書きかけ・形が違うものは、提案しない（打っている途中で邪魔をしない）", () => {
    for (const email of ["", "emma", "emma@", "emma@g", "emma@gmail", "@gmail.com", "a@b@gmail.com", "emma@ gmial.com", "emma @gmial.com"]) {
      expect(suggestEmailFix(email), email).toBeNull();
    }
  });
});
