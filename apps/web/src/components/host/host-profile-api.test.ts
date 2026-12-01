import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonInit, mutate } from "./host-profile-api";
import { DialogMessage } from "./HostProfileForms";

const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));
afterEach(() => vi.unstubAllGlobals());

describe("a refused public name (#911)", () => {
  it("carries the rule and the field the server named", async () => {
    answer(422, { error: { code: "INVALID_INPUT", reason: "PUBLIC_NAME_RESERVED", field: "publicDisplayNameEn" } });
    expect(await mutate("/host/api/public-name", jsonInit("PUT", {}), () => null)).toEqual({ kind: "rejected", code: "INVALID_INPUT", status: 422, reason: "PUBLIC_NAME_RESERVED", field: "publicDisplayNameEn" });
  });

  it("still reads an older server's refusal (code only), and ignores a reason that is not text", async () => {
    answer(422, { error: { code: "INVALID_INPUT" } });
    expect(await mutate("/host/api/public-name", jsonInit("PUT", {}), () => null)).toEqual({ kind: "rejected", code: "INVALID_INPUT", status: 422 });
    answer(422, { error: { code: "INVALID_INPUT", reason: 7, field: null } });
    expect(await mutate("/host/api/public-name", jsonInit("PUT", {}), () => null)).toEqual({ kind: "rejected", code: "INVALID_INPUT", status: 422 });
  });
});

describe("the message under the name field", () => {
  it("ends with the way to ask NIHO only when it says so", () => {
    const withLink = renderToStaticMarkup(createElement(DialogMessage, { message: "名前に「NIHO」「事務局」を含む名前は、ご自身では付けられません。", contact: true }));
    expect(withLink).toContain('role="alert"');
    expect(withLink).toContain("mailto:info@niho.life");
    expect(withLink).toContain("NIHOに問い合わせ");
    const plain = renderToStaticMarkup(createElement(DialogMessage, { message: "名前を入れてください。" }));
    expect(plain).not.toContain("mailto:");
    expect(renderToStaticMarkup(createElement(DialogMessage, { message: null, contact: true }))).toBe("");
  });
});
