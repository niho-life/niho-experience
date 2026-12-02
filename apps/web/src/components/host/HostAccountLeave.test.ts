import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { nihoWebOrigin: "https://niho.example.test" } }));
vi.mock("./HostAppWindow", () => ({ HostLoginLink: () => null }));

import { closureBlockerRows, sameHostName } from "@/host/closure";
import { AccountLeaveSection, type AccountLeaveItem } from "./HostAccountPanel";

const OWNER: AccountLeaveItem = { providerId: "synthetic-host", providerName: "合成のホスト", role: "OWNER", leave: false, closure: { status: "live", blockers: [] } };
const MEMBER: AccountLeaveItem = { providerId: "other-host", providerName: "別の合成ホスト", role: "COHOST", leave: true, closure: null };
const render = (items?: AccountLeaveItem[]) => renderToStaticMarkup(createElement(AccountLeaveSection, items ? { items } : {}));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("アカウント画面の「やめたいとき」（#942）", () => {
  it("見出しは短い名詞。アカウントを消すのは、まだ事務局へ。保存の期間は書かない", () => {
    const html = render();
    expect(html).toMatch(/<h2[^>]*>やめたいとき<\/h2>/);
    expect(html).toContain("アカウントを消すときは、事務局へ連絡してください。");
    expect(html).toContain('href="mailto:info@niho.life');
    expect(text(render([OWNER, MEMBER]))).not.toMatch(/保存|\d+\s*(年|か月|ヶ月|日間)/);
  });

  it("メンバー（オーナー以外）は、役割と「抜ける」。抜けられない設定のときは出さない", () => {
    const html = render([MEMBER]);
    expect(html).toContain("別の合成ホスト");
    expect(html).toContain("スタッフ");
    expect(html).toMatch(/<button[^>]*type="button"[^>]*>抜ける<\/button>/);
    expect(render([{ ...MEMBER, leave: false }])).not.toContain("抜ける");
  });

  it("オーナーには、閉じる前に片付けるものを、それぞれの画面へのリンクと一緒に出す", () => {
    const html = render([{ ...OWNER, closure: { status: "live", blockers: [
      { kind: "UPCOMING_BOOKINGS", count: 2 }, { kind: "APPROVALS", count: 1 }, { kind: "PAYOUTS", count: 3 }, { kind: "QUEUED", count: 1 },
    ] } }]);
    const words = text(html);
    expect(words).toContain("閉じる前に");
    expect(words).toContain("これからの予約 2件");
    expect(words).toContain("承認待ちの申込 1件");
    expect(words).toContain("精算の済んでいない売上 3件");
    expect(words).toContain("送信待ちのお知らせ 1件");
    // Each to the screen that settles it, for this host; the office's own things to the contact; what settles itself says so.
    expect(html).toMatch(/<a href="\/host\/bookings\?providerId=synthetic-host"[^>]*>開く<\/a>/);
    expect(html).toMatch(/<a href="\/host\/sales\?providerId=synthetic-host"[^>]*>開く<\/a>/);
    expect(words).toContain("しばらくすると片付きます");
    expect(html.match(/href="mailto:info@niho\.life/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("片付けるものが無いとき・確かめられなかったときを分けて言い、閉じるボタンは片付いたときだけ押せる", () => {
    expect(text(render([OWNER]))).toContain("片付けるものはありません。");
    const failed = render([{ ...OWNER, closure: { status: "error" } }]);
    expect(text(failed)).toContain("確かめられませんでした。");
    expect(text(failed)).not.toContain("片付けるものはありません。");
    expect(failed).toMatch(/<button[^>]*disabled=""[^>]*>ホストを閉じる<\/button>/);
    const open = render([OWNER]);
    expect(open).toMatch(/<button type="button"(?![^>]*disabled)[^>]*>ホストを閉じる<\/button>/);
    expect(open).not.toContain("上の一覧が片付くと、閉じられます。");
    const blocked = render([{ ...OWNER, closure: { status: "live", blockers: [{ kind: "HOLDS", count: 1 }] } }]);
    expect(blocked).toMatch(/<button[^>]*disabled=""[^>]*>ホストを閉じる<\/button>/);
    expect(text(blocked)).toContain("上の一覧が片付くと、閉じられます。");
    // What closing does, and that it cannot be undone, comes before the button.
    expect(text(open)).toContain("閉じると、ページと受付を止め、紹介文・写真・メンバーを外します。予約と精算の記録は残ります。閉じたホストは元に戻せません。");
    expect(open.indexOf("元に戻せません")).toBeLessThan(open.indexOf("ホストを閉じる"));
    expect(text(open)).not.toContain("準備中");
  });

  it("閉じたあとは、そのことを一行で言う", () => {
    expect(text(renderToStaticMarkup(createElement(AccountLeaveSection, { items: [], closed: true })))).toContain("ホストを閉じました。");
    expect(text(render([]))).not.toContain("ホストを閉じました。");
  });

  it("オーナーの確認が読めない（Experience のアカウントではない）ときは、そのホストの行を出さない", () => {
    expect(render([{ ...OWNER, closure: null }])).not.toContain("合成のホスト");
  });
});

describe("アカウントを消す（#942 の3本目）", () => {
  const withDeletion = (ownerOf: string[]) => renderToStaticMarkup(createElement(AccountLeaveSection, { items: [], deletion: { ownerOf } }));

  it("オーナーのホストが無ければ押せ、消すと何が起きるかを先に言う。事務局への連絡の文は出さない", () => {
    const html = withDeletion([]);
    expect(html).toContain("アカウント");
    expect(text(html)).toContain("アカウントを消すと、NIHO アカウントでこのホスト画面に入れなくなり、名前・メールアドレスなどの連絡先を消します。");
    // The account screen never says 結び付け (an internal word; e2e host-screens checks the whole page).
    expect(text(html)).not.toContain("結び付け");
    expect(html).toMatch(/<button type="button"(?![^>]*disabled)[^>]*>アカウントを消す<\/button>/);
    expect(html).not.toContain("事務局へ連絡してください");
  });

  it("オーナーのホストが残っていれば、その名前を出して、先に閉じるように言い、押せない", () => {
    const html = withDeletion(["合成のホスト", "別の合成ホスト"]);
    expect(text(html)).toContain("先に、オーナーのホスト（合成のホスト、別の合成ホスト）を閉じてください。");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>アカウントを消す<\/button>/);
  });

  it("ここで消せないとき（NIHO のログインなど）は、事務局への連絡のまま", () => {
    expect(text(render())).toContain("アカウントを消すときは、事務局へ連絡してください。");
    expect(render()).not.toContain(">アカウントを消す</button>");
  });
});

describe("閉じる前に片付けるものの行（#942）", () => {
  it("並びはそのまま、行き先はホストを付けた画面か、事務局か、待てば済むか", () => {
    const rows = closureBlockerRows("synthetic-host", [
      { kind: "MESSAGES", count: 1 }, { kind: "DISPUTES", count: 1 }, { kind: "HOLDS", count: 2 },
    ]);
    expect(rows.map(({ kind, href, office, waits }) => [kind, href, office, waits])).toEqual([
      ["MESSAGES", "/host/messages?providerId=synthetic-host", false, false],
      ["DISPUTES", null, true, false],
      ["HOLDS", null, false, true],
    ]);
  });
});

describe("閉じる前の名前の確かめ（#942）", () => {
  it("幅・前後と続く空白を揃えて比べ、空の名前とは一致させない", () => {
    expect(sameHostName("合成のホスト", "合成のホスト")).toBe(true);
    expect(sameHostName("  Ｓｙｎｔｈｅｔｉｃ   Host ", "Synthetic Host")).toBe(true);
    expect(sameHostName("合成のホス", "合成のホスト")).toBe(false);
    expect(sameHostName("", "")).toBe(false);
    expect(sameHostName(" ", " ")).toBe(false);
  });
});
