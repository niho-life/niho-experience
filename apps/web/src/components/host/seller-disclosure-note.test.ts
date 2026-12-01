import { describe, expect, it } from "vitest";
import { firstSellerName, SELLER_FIRST_NOTE } from "./seller-disclosure-note";

describe("販売者表示の最初の入力の説明（#891 7）", () => {
  it("言う：独立販売ではあなたが販売者、何が載るか、住所と電話は体験のページに載る、名前は同意のあと変えられない", () => {
    expect(SELLER_FIRST_NOTE.title).toBe("独立販売では、あなたが販売者です");
    const text = SELLER_FIRST_NOTE.lines.join("\n");
    // docs/provider-seller-disclosure.md と、ホスト募集のページと同じ公開範囲。
    expect(text).toContain("名前・所在地・電話番号・メールアドレス（法人・事業者は運営責任者名も）");
    expect(text).toContain("この住所と電話番号は、体験のページに載ります");
    expect(text).toContain("販売者名は、独立販売に同意したあと、変えられません");
    expect(text).toContain("特定商取引法に基づく表記");
  });

  it("名前の初期値：販売者としてすでにある名前を先に、無ければ登録した掲載名（前後の空白は除く）、どちらも無ければ空", () => {
    expect(firstSellerName({ registered: "鎌倉の台所", listingName: "別の名前" })).toBe("鎌倉の台所");
    expect(firstSellerName({ registered: "", listingName: "  鎌倉の台所 " })).toBe("鎌倉の台所");
    expect(firstSellerName({ registered: "", listingName: null })).toBe("");
    expect(firstSellerName({ registered: "", listingName: undefined })).toBe("");
  });
});
