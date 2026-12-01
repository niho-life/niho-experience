import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HostContactLink, hostContactHref } from "./HostContactLink";

const decode = (href: string) => {
  const url = new URL(href);
  return { to: url.pathname, subject: url.searchParams.get("subject"), body: url.searchParams.get("body") };
};

describe("hostContactHref", () => {
  it("宛先は info@niho.life、件名はこれまでと同じ", () => {
    expect(hostContactHref()).toBe(`mailto:info@niho.life?subject=${encodeURIComponent("NIHO Travel ホスト")}`);
    expect(decode(hostContactHref())).toEqual({ to: "info@niho.life", subject: "NIHO Travel ホスト", body: null });
  });

  it("予約番号を渡すと、本文の先頭に入る", () => {
    const { subject, body, to } = decode(hostContactHref({ bookingId: "5b0e5c1e-3f0a-4d3e-9a64-0c2d7a1f8b11" }));
    expect(to).toBe("info@niho.life");
    expect(subject).toBe("NIHO Travel ホスト");
    expect(body).toBe("予約番号: 5b0e5c1e-3f0a-4d3e-9a64-0c2d7a1f8b11\r\n\r\n");
  });

  it("本文には予約番号だけ入り、氏名・メールアドレス・電話番号は入らない", () => {
    const href = hostContactHref({ bookingId: "5b0e5c1e-3f0a-4d3e-9a64-0c2d7a1f8b11" });
    const text = decodeURIComponent(href);
    expect(text).not.toMatch(/[\w.+-]+@(?!niho\.life)[\w-]+\.[\w.-]+/);
    expect(text).not.toMatch(/\d{2,4}-\d{2,4}-\d{3,4}|tel:|\+81/);
  });

  it("予約番号の形でない値（連絡先・名前・改行）は本文に入れない", () => {
    for (const bookingId of ["taro@example.com", "山田 太郎", "090-1234-5678", "5b0e5c1e-3f0a-4d3e-9a64-0c2d7a1f8b11\r\nBcc: x@example.com", "bk_9f2c71a0", "", "   ", null, undefined, "a".repeat(36)]) {
      const { body } = decode(hostContactHref({ bookingId }));
      expect(body, String(bookingId)).toBeNull();
    }
  });
});

describe("HostContactLink", () => {
  it("既定は「NIHOに問い合わせ」の文字のリンク", () => {
    const html = renderToStaticMarkup(createElement(HostContactLink));
    expect(html).toContain("NIHOに問い合わせ");
    expect(html).toContain('href="mailto:info@niho.life?subject=');
    expect(html).toContain("<svg");
  });

  it("予約番号を渡すとリンクの本文に入る", () => {
    const html = renderToStaticMarkup(createElement(HostContactLink, { bookingId: "5b0e5c1e-3f0a-4d3e-9a64-0c2d7a1f8b11" }));
    expect(decodeURIComponent(html)).toContain("body=予約番号: 5b0e5c1e-3f0a-4d3e-9a64-0c2d7a1f8b11");
  });

  it("行の形（className と中身）に差し替えられる", () => {
    const html = renderToStaticMarkup(createElement(HostContactLink, { className: "menu-row" }, createElement("span", null, "ヘルプ・問い合わせ")));
    expect(html).toContain('class="menu-row"');
    expect(html).toContain("<span>ヘルプ・問い合わせ</span>");
    expect(html).not.toContain("NIHOに問い合わせ");
  });
});
