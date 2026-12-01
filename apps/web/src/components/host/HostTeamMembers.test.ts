import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostTeamMembers } from "./HostTeamMembers";

const OWNER = { id: `hst_${"1".repeat(32)}`, label: "owner@example.test", role: "OWNER" as const };
const STAFF = { id: `hst_${"2".repeat(32)}`, label: "staff@example.test", role: "COHOST" as const };
const render = (props: Parameters<typeof HostTeamMembers>[0]) => renderToStaticMarkup(createElement(HostTeamMembers, props));

describe("メンバーの自分の行（#869）", () => {
  it("自分の行は、メンバーの一覧が返すメールアドレスではなく、NIHO アカウントの名前を出す（「あなた」の印つき）", () => {
    const html = render({ members: [OWNER, STAFF], selfId: OWNER.id, selfLabel: "山田 花子" });
    expect(html).toContain("山田 花子");
    expect(html).toContain("（あなた）");
    expect(html).not.toContain("owner@example.test");
  });

  it("ほかのメンバーの行は、そのまま（メールアドレス）。自分の名前で置き換えない", () => {
    const html = render({ members: [OWNER, STAFF], selfId: OWNER.id, selfLabel: "山田 花子" });
    expect(html).toContain("staff@example.test");
    expect(html.match(/山田 花子/g)).toHaveLength(1);
  });

  it("名前が渡されないときは、いままでどおり一覧の文字を出す", () => {
    const html = render({ members: [OWNER, STAFF], selfId: OWNER.id });
    expect(html).toContain("owner@example.test");
  });

  it("メンバーが1人だけのホストは、役割と担当を出さない。2人以上なら出す", () => {
    const alone = render({ members: [OWNER], selfId: OWNER.id, selfLabel: "山田 花子" });
    expect(alone).toContain("山田 花子");
    expect(alone).not.toContain("オーナー");
    expect(alone).not.toContain("すべての体験");
    const team = render({ members: [OWNER, STAFF], selfId: OWNER.id, selfLabel: "山田 花子" });
    expect(team).toContain("オーナー");
    expect(team).toContain("スタッフ");
    expect(team).toContain("すべての体験");
  });
});
