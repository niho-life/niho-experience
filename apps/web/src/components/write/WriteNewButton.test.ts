import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WriteNewButton, writeNewChoices, writeNewPath } from "./WriteNewButton";

const hostA = { id: "provider-a", displayName: "ホストA" };
const hostB = { id: "provider-b", displayName: "ホストB" };
const render = (props: Partial<Parameters<typeof WriteNewButton>[0]> = {}) => renderToStaticMarkup(createElement(WriteNewButton, { providers: [hostA], experience: null, ...props }));

describe("「新しい記事」（#927）", () => {
  it("書く名義が1つなら、押すとそのまま空の書く画面へ（言語・題を先に聞く画面は無い）", () => {
    const html = render();
    expect(html).toContain('href="/write/new"');
    expect(html).toContain("新しい記事");
    expect(html).not.toContain("<dialog");
    expect(html).not.toContain("下書きを作成");
  });

  it("体験から来たときは、その体験の語をそのまま渡す", () => {
    expect(render({ experience: "tea-walk" })).toContain('href="/write/new?experience=tea-walk"');
  });

  it("名義が複数のときだけ、どの名義で書くかを選ぶ（作成後は変えられない）", () => {
    const html = render({ providers: [hostA, hostB] });
    expect(html).toContain("<dialog");
    expect(html).toContain("作成後に名義は変更できません");
    expect(html).toContain('href="/write/new?as=provider-a"');
    expect(html).toContain('href="/write/new?as=provider-b"');
    expect(html).toContain("<button");
  });

  it("記事ライターが使えるときだけ「自分の記事」を足す。ホストが0件でも、それが1つの名義", () => {
    expect(writeNewChoices([hostA], "authorized").map((choice) => choice.as)).toEqual(["provider-a", "writer"]);
    for (const status of ["disabled", "revoked", "unavailable"] as const) expect(writeNewChoices([hostA], status).map((choice) => choice.as)).toEqual(["provider-a"]);
    expect(render({ providers: [], writerStatus: "authorized" })).toContain('href="/write/new"');
  });

  it("行き先は、渡された道（検証用の画面）にも付く", () => {
    expect(writeNewPath("/write/write-e2e-fixture/new", "tea-walk", "writer")).toBe("/write/write-e2e-fixture/new?experience=tea-walk&as=writer");
    expect(writeNewPath("/write/new", null)).toBe("/write/new");
  });
});
