import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/config", () => ({ config: { nihoWebOrigin: "https://niho.example.test" } }));
vi.mock("./HostAppWindow", () => ({ HostLoginLink: () => null }));

import { AccountLeaveSection } from "./HostAccountPanel";

describe("アカウント画面の「やめたいとき」（決定 K、#890 9）", () => {
  it("ページと受付はいつでも止められること、登録の取り消しは事務局へ、問い合わせを言う。保存の期間は書かない", () => {
    const html = renderToStaticMarkup(createElement(AccountLeaveSection));
    expect(html).toContain("やめたいとき");
    expect(html).toContain("ページと受付は、いつでも止められます。登録の取り消しは、事務局へ連絡してください。");
    expect(html).toContain("NIHOに問い合わせ");
    expect(html).toContain('href="mailto:info@niho.life');
    // 保存の期間（年・日・か月）には触れない。
    expect(html).not.toMatch(/保存|\d+\s*(年|か月|ヶ月|日間)/);
  });
});
