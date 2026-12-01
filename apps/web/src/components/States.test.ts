import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { JA_STATIC_COPY_V1 } from "@/lib/ja-static-copy";
import { ErrorState, NotFoundState } from "./States";
import { SiteLocaleProvider } from "./SiteLocale";

type ProviderProps = Parameters<typeof SiteLocaleProvider>[0];
const en = (node: React.ReactElement) => renderToStaticMarkup(createElement(SiteLocaleProvider, { locale: "en" } as ProviderProps, node));
const ja = (node: React.ReactElement) => renderToStaticMarkup(createElement(SiteLocaleProvider, { locale: "ja", values: JA_STATIC_COPY_V1 } as ProviderProps, node));

describe("失敗の画面は日英で同じ部品（#886）", () => {
  it("英語：何が起きたか、もう一度、ヘルプ、支払い済みの人への一言", () => {
    const html = en(createElement(ErrorState, { retryHref: "/experiences" }));
    expect(html).toContain("We couldn&#x27;t load this page");
    expect(html).toContain("If you already paid, use your confirmation email");
    expect(html).toContain('href="/experiences"');
    expect(html).toContain("Try again");
    expect(html).toContain('href="/help"');
  });

  it("日本語：一時的な失敗を「日本語版は未公開」と言わず、同じ4つを日本語で言う", () => {
    const html = ja(createElement(ErrorState, { retryHref: "/ja" }));
    expect(html).toContain("このページを読み込めませんでした");
    expect(html).toContain("すでにお支払い済みの場合は、確認メールからご予約の状況をご確認ください");
    expect(html).toContain("もう一度試す");
    expect(html).toContain('href="/ja"');
    expect(html).toContain('href="/ja/help"');
    expect(html).toContain('href="/ja/experiences"');
    expect(html).not.toContain("日本語版はまだ公開されていません");
    expect(html).not.toContain("We couldn");
  });

  it("題は指定できる。もう一度の手段が無ければ、主ボタンは体験一覧", () => {
    const html = ja(createElement(ErrorState, { title: "体験一覧を読み込めませんでした" }));
    expect(html).toContain("体験一覧を読み込めませんでした");
    expect(html).not.toContain("もう一度試す");
    expect(html).toContain("すべての体験を見る");
  });
});

describe("404 も日英で同じ部品（#886）", () => {
  it("英語：ページ・体験", () => {
    expect(en(createElement(NotFoundState))).toContain("We couldn&#x27;t find that page");
    const experience = en(createElement(NotFoundState, { kind: "experience" }));
    expect(experience).toContain("This experience isn&#x27;t available");
    expect(experience).toContain("Nothing has been booked.");
    expect(experience).toContain("See all experiences");
  });

  it("日本語：ページ・体験。体験の404は、何も予約されていないと言う", () => {
    const page = ja(createElement(NotFoundState));
    expect(page).toContain("お探しのページが見つかりませんでした");
    expect(page).toContain('href="/ja/experiences"');
    const experience = ja(createElement(NotFoundState, { kind: "experience" }));
    expect(experience).toContain("この体験は利用できません");
    expect(experience).toContain("予約は何も行われていません");
    expect(experience).toContain("すべての体験を見る");
    expect(experience).not.toContain("Not listed");
  });
});
