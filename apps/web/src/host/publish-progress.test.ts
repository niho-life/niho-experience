import { describe, expect, it } from "vitest";
import { checklistFinished, publishChecklist, type ProgressProduct } from "./publish-progress";

const product = (over: Partial<ProgressProduct> = {}): ProgressProduct => ({ id: "p1", title: "Synthetic walk", status: "DRAFT", publicationBlockers: [], pageBlockers: [], bookingBlockers: [], bookingOpen: false, ...over });
const row = (list: ReturnType<typeof publishChecklist>, stage: "stage1" | "stage2", key: string) => list![stage].rows.find((entry) => entry.key === key)!;

describe("ホームの「公開までの道のり」 (#706)", () => {
  it("before the first experience: the page row asks to make one, the host row is done, and nothing is published", () => {
    const list = publishChecklist([], "合成ホスト")!;
    expect(list.experienceId).toBeNull();
    expect(row(list, "stage1", "host")).toMatchObject({ done: true, detail: "合成ホスト として登録しました" });
    expect(row(list, "stage1", "page")).toMatchObject({ done: false, action: "作る", href: "/host/experiences/new", next: true });
    expect(row(list, "stage1", "publish-page").done).toBe(false);
    expect(list.stage1.done).toBe(false);
    expect(list.stage2.done).toBe(false);
  });

  it("before the first experience, stage two is only a heading that says 「あとで行うこと」: nothing in it is called done (#891)", () => {
    const list = publishChecklist([], "合成ホスト")!;
    expect(list.stage1).toMatchObject({ title: "公開まで", open: true });
    expect(list.stage2).toMatchObject({ title: "予約を受けるまで", lead: "あとで行うこと", open: false, done: false, rows: [] });
  });

  it("a draft with the page's reasons left: names them, links to the editor, and the stage-two rows follow the booking reasons", () => {
    const list = publishChecklist([product({ pageBlockers: ["PHOTOS_REQUIRED", "PRICE_REQUIRED"], bookingBlockers: ["SUPPORT_CONSENT_REQUIRED", "CONNECT_NOT_READY", "SELLER_REQUIRED", "SCHEDULE_REQUIRED"] })], "ホスト")!;
    expect(list.stage1.open).toBe(true);
    expect(list.stage2.open).toBe(false);
    expect(row(list, "stage1", "page")).toMatchObject({ done: false, detail: "残り：写真（と写真の説明）・料金", href: "/host/experiences/p1", action: "続ける", next: true });
    expect(row(list, "stage1", "publish-page")).toMatchObject({ done: false, detail: "上の項目がそろうと公開できます", next: false });
    expect(row(list, "stage2", "support")).toMatchObject({ done: false, href: "/host/settings#settings-support" });
    expect(row(list, "stage2", "payout")).toMatchObject({ done: false, href: "/host/settings#settings-payout" });
    // 売り方がまだ（SELLER_REQUIRED）：受取口座の登録が必要、とは言わず、売り方の行も販売者の行も「売り方を選ぶ」の側に寄せる。
    expect(list.stage2.rows.map((entry) => entry.key)).not.toContain("seller");
    expect(row(list, "stage2", "schedule")).toMatchObject({ done: false, href: expect.stringContaining("/host/calendar?") });
    // カレンダー is named the checklist's host (#964): the calendar does not guess it. Every other link names none.
    expect(row(list, "stage2", "schedule").href).toBe("/host/calendar?experience=p1");
    const named = publishChecklist([product({ pageBlockers: ["PHOTOS_REQUIRED"], bookingBlockers: ["SCHEDULE_REQUIRED"] })], "ホスト", "prov-1")!;
    expect(row(named, "stage2", "schedule").href).toBe("/host/calendar?providerId=prov-1&experience=p1");
    expect(row(named, "stage1", "page").href).toBe("/host/experiences/p1");
    expect(row(list, "stage2", "open-booking").detail).toContain("残り：");
    expect(row(list, "stage2", "open-booking").next).toBe(false);
  });

  it("shows the contact address's confirmation only while the server still lists it as a reason for the page (#708)", () => {
    const withReason = publishChecklist([product({ pageBlockers: ["NOTIFICATION_ADDRESS_REQUIRED"], publicationBlockers: ["NOTIFICATION_ADDRESS_REQUIRED"] })], "ホスト")!;
    expect(row(withReason, "stage1", "notification")).toMatchObject({ done: false, title: "通知メールの宛先の確認", href: "/host/account#account-notification", action: "確認する", next: false });
    expect(row(withReason, "stage1", "publish-page")).toMatchObject({ done: false, detail: "上の項目がそろうと公開できます" });
    // The page's content row stays the one primary step; the address does not turn the page's content rows unfinished.
    expect(row(withReason, "stage1", "page").done).toBe(true);
    const without = publishChecklist([product()], "ホスト")!;
    expect(without.stage1.rows.map((entry) => entry.key)).toEqual(["host", "page", "publish-page"]);
    expect(publishChecklist([], "ホスト")!.stage1.rows.map((entry) => entry.key)).toEqual(["host", "page", "publish-page"]);
  });

  it("the page is ready: publishing is the next step, and the page needs no payout account", () => {
    const list = publishChecklist([product({ bookingBlockers: ["CONNECT_NOT_READY", "SCHEDULE_REQUIRED"] })], "ホスト")!;
    expect(row(list, "stage1", "page")).toMatchObject({ done: true, detail: "題と説明・写真・料金・取消条件がそろいました" });
    expect(row(list, "stage1", "publish-page")).toMatchObject({ done: false, detail: "公開できます", next: true });
    expect(list.stage1.done).toBe(false);
  });

  it("the page is public and bookings wait: stage one is done and stage two lists what is left", () => {
    const list = publishChecklist([product({ status: "PUBLISHED", salesPlan: { plan: "INDEPENDENT_10" }, bookingBlockers: ["CONNECT_NOT_READY", "SCHEDULE_REQUIRED"] })], "ホスト")!;
    expect(list.stage1).toMatchObject({ done: true, open: false });
    expect(list.stage2.open).toBe(true);
    expect(row(list, "stage1", "publish-page")).toMatchObject({ done: true, detail: "公開中" });
    expect(row(list, "stage2", "payout").done).toBe(false);
    expect(row(list, "stage2", "sales-plan")).toMatchObject({ done: true, detail: "選んだ売り方：独立販売 10%", href: "/host/experiences/p1?edit=sales" });
    expect(row(list, "stage2", "seller").done).toBe(true);
    expect(row(list, "stage2", "schedule").done).toBe(false);
    expect(row(list, "stage2", "open-booking")).toMatchObject({ done: false, detail: "残り：受取口座・開催枠", action: "始める", next: false });
  });

  it("everything but the last step: starting bookings is next and says it publishes the page too", () => {
    const list = publishChecklist([product({ status: "PUBLISHED", salesPlan: { plan: "NIHO_SUPPORT_15" } })], "ホスト")!;
    expect(row(list, "stage2", "open-booking")).toMatchObject({ done: false, next: true, detail: "始められます。ページも同時に公開されます" });
    for (const key of ["sales-plan", "schedule"]) expect(row(list, "stage2", key).done).toBe(true);
    // NIHOサポートの受付では、サーバーは受取口座を見ない。理由が無くても「済み」とは言わず、確かめていないと言う。
    expect(row(list, "stage2", "payout")).toMatchObject({ done: false, detail: "まだ確かめていません。報酬を受け取るのに必要です", action: "見る" });
    // NIHOサポートでは、販売者の行は出さない（自分の販売者表示は要らない）。
    expect(list.stage2.rows.map((entry) => entry.key)).not.toContain("seller");
  });

  it("reads the old single list when the split is missing, and treats READINESS_* as the payout account", () => {
    const list = publishChecklist([{ id: "p1", title: "x", status: "DRAFT", publicationBlockers: ["READINESS_EXPIRED", "SCHEDULE_REQUIRED"] }], "ホスト")!;
    expect(row(list, "stage2", "payout").done).toBe(false);
    expect(row(list, "stage2", "schedule").done).toBe(false);
  });

  it("is finished (no card) once every experience takes bookings; with several, it follows the first that does not and names it", () => {
    expect(checklistFinished([product({ status: "PUBLISHED", bookingOpen: true })])).toBe(true);
    expect(publishChecklist([product({ status: "PUBLISHED", bookingOpen: true })], "ホスト")).toBeNull();
    const two = publishChecklist([product({ id: "a", title: "A", status: "PUBLISHED", bookingOpen: true }), product({ id: "b", title: "B" })], "ホスト")!;
    expect(two.experienceId).toBe("b");
    expect(two.experienceTitle).toBe("B");
    expect(publishChecklist([product()], "ホスト")!.experienceTitle).toBeNull();
  });

  it("never calls what the server did not confirm done: no plan chosen means the payout account is not 済み (#891)", () => {
    // 売り方を選んでいない（SELLER_REQUIRED だけが返る）：以前は、受取口座と売上の受け取り方が「済み」になっていた。
    const list = publishChecklist([product({ status: "PUBLISHED", salesPlan: null, pageBlockers: [], bookingBlockers: ["SELLER_REQUIRED", "SCHEDULE_REQUIRED"] })], "ホスト")!;
    expect(row(list, "stage2", "sales-plan")).toMatchObject({ done: false, action: "選ぶ", detail: "NIHO に任せるか、自分で売るかを選びます", href: "/host/experiences/p1?edit=sales" });
    expect(row(list, "stage2", "payout")).toMatchObject({ done: false, detail: "売り方を選ぶと、はっきりします" });
    // 「予約の受付を始める」の残りも、「受取口座の登録」ではなく「売り方を選ぶ」。
    expect(row(list, "stage2", "open-booking").detail).toBe("残り：売り方を選ぶ・開催枠");
    expect(list.stage2.rows.map((entry) => entry.key)).toEqual(["sales-plan", "payout", "schedule", "open-booking"]);
    // 一覧が売り方を言わなかったとき（salesPlan が無い）も、確かめられないので「まだ」。
    const unknown = publishChecklist([product({ status: "PUBLISHED" })], "ホスト")!;
    expect(row(unknown, "stage2", "sales-plan").done).toBe(false);
    expect(row(unknown, "stage2", "payout").done).toBe(false);
    // 受取口座がまだ無い人への SALES_PLAN_REQUIRED も、同じく売り方を選ぶ行になる。
    expect(row(publishChecklist([product({ status: "PUBLISHED", salesPlan: null, bookingBlockers: ["SALES_PLAN_REQUIRED"] })], "ホスト")!, "stage2", "sales-plan").done).toBe(false);
  });

  it("a previous contract (no plan, no consent reasons left) counts as done only because the server checked it", () => {
    const list = publishChecklist([product({ status: "PUBLISHED", salesPlan: null, bookingBlockers: ["SCHEDULE_REQUIRED"] })], "ホスト")!;
    expect(row(list, "stage2", "sales-plan")).toMatchObject({ done: true, detail: "選びました" });
    expect(row(list, "stage2", "payout").done).toBe(true);
  });

  it("opens only the stage the host is in: the page first, then the bookings once it is public", () => {
    expect(publishChecklist([product()], "ホスト")).toMatchObject({ stage1: { open: true }, stage2: { open: false, lead: "公開のあとで行います。" } });
    expect(publishChecklist([product({ status: "PUBLISHED" })], "ホスト")).toMatchObject({ stage1: { open: false, done: true }, stage2: { open: true } });
  });

  it("links 「売り方を選ぶ」 to the sales plan editor with the provider kept in the query, once (#891)", () => {
    const list = publishChecklist([product({ status: "PUBLISHED", salesPlan: null, bookingBlockers: ["SELLER_REQUIRED"] })], "ホスト")!;
    const href = row(list, "stage2", "sales-plan").href;
    expect(href).toBe("/host/experiences/p1?edit=sales");
    expect(href.split("?")).toHaveLength(2);
    expect(row(publishChecklist([product({ status: "PUBLISHED", salesPlan: null, bookingBlockers: ["SELLER_REQUIRED"] })], "ホスト")!, "stage2", "sales-plan").href).toBe("/host/experiences/p1?edit=sales");
    expect(row(publishChecklist([product({ id: "a/b", status: "PUBLISHED", salesPlan: null, bookingBlockers: ["SELLER_REQUIRED"] })], "ホスト")!, "stage2", "sales-plan").href).toBe("/host/experiences/a%2Fb?edit=sales");
  });

  it("says the payout account is 済み only for a sale the server checks it for (独立販売, a previous direct contract), never for NIHOサポート or 代理受領 (#891)", () => {
    const payout = (salesPlan: ProgressProduct["salesPlan"], blockers: string[] = []) => row(publishChecklist([product({ status: "PUBLISHED", salesPlan, bookingBlockers: blockers })], "ホスト")!, "stage2", "payout");
    expect(payout({ plan: "INDEPENDENT_10" })).toMatchObject({ done: true, detail: "準備ができました", action: "見る" });
    expect(payout({ plan: "INDEPENDENT_10" }, ["CONNECT_NOT_READY"])).toMatchObject({ done: false, action: "つなぐ" });
    expect(payout(null)).toMatchObject({ done: true });
    for (const plan of ["NIHO_SUPPORT_15", "SUPPORTED_15", "MANAGED_20"]) {
      expect(payout({ plan }), plan).toMatchObject({ done: false, detail: "まだ確かめていません。報酬を受け取るのに必要です", action: "見る" });
      expect(payout({ plan }, ["CONNECT_NOT_READY"]), plan).toMatchObject({ done: false, action: "見る" });
    }
    expect(payout({})).toMatchObject({ done: false, detail: "まだ確かめていません。報酬を受け取るのに必要です" });
    expect(payout(undefined)).toMatchObject({ done: false, detail: "売り方を選ぶと、はっきりします" });
  });
});
