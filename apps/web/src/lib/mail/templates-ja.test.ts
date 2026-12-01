import { describe, expect, it } from "vitest";
import type { BookingConfirmationEmail, BookingLinkEmail, BookingMeetingGuideEmail, BookingNoticeEmail, ReviewInvitationEmail } from "@niho-experience/experience-store";
import { bookingConfirmationEmail, bookingLinkEmail, bookingMeetingGuideEmail, bookingMessageEmail, bookingNoticeEmail, questionReplyEmail, reviewInvitationEmail, supportBookingMessageEmail, type RenderedMail } from "./templates";

/** 日本語で申し込んだゲストへのメール（#59）。合成データのみ。 */
const SITE = "https://experience.example";
const GRANT = "sampleGrantAbcdefghijklmnopqrstuvwxyz012345";
const NOW = new Date("2026-11-01T00:00:00.000Z");

const confirmation: BookingConfirmationEmail = {
  publicBookingId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  guestEmail: "guest@example.com",
  guestName: "合成 花子",
  guestLanguage: "JA",
  experienceTitle: "合成の茶道体験",
  experienceSlug: "sample-tea",
  japaneseOnly: false,
  localDate: "2026-11-14",
  localStartTime: "10:00",
  timeZone: "Asia/Tokyo",
  startUtc: "2026-11-14T01:00:00.000Z",
  adultCount: 2,
  childCount: 1,
  totalAmount: 10_000,
  currency: "JPY",
  cancellationPolicy: "FREE_UNTIL_24H",
  cancellationWindowMinutesBeforeStart: 1_440,
  cancellationRefundBasisPoints: 10_000,
  hostDisplayName: "合成ホスト",
};
const facts = { publicBookingId: confirmation.publicBookingId, guestEmail: "guest@example.com", guestName: "合成 花子", guestLanguage: "JA" as const, experienceTitle: "合成の茶道体験", experienceSlug: "sample-tea", localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo", hostDisplayName: "合成ホスト" };

const links = (mail: RenderedMail) => [...mail.text.matchAll(/https?:\/\/\S+/g)].map((match) => match[0]);
/** 英語のまま残る語（English の固定文）が、日本語のメールに混ざらない。 */
const noEnglishSentence = (mail: RenderedMail) => expect(`${mail.subject}\n${mail.text}`).not.toMatch(/\b(Hi|Your booking|Booking reference|Reply to this email|NIHO support will)\b/);

describe("日本語のゲストへのメール（#59）", () => {
  it("確定メール：日本語で、日付・人数・金額・取消条件・日本語の体験ページと事務局の案内を言う", () => {
    const mail = bookingConfirmationEmail(confirmation, { siteUrl: SITE, now: NOW, bookingPageGrant: GRANT });
    expect(mail.subject).toBe("ご予約が確定しました：合成の茶道体験（2026年11月14日(土) 10:00）");
    expect(mail.text).toContain("合成 花子 様");
    expect(mail.text).toContain("お支払い額: 10,000円");
    expect(mail.text).toContain("人数: 大人2名、子ども1名");
    expect(mail.text).toContain("日本時間");
    expect(mail.text).toContain("まで無料でキャンセルできます");
    expect(mail.text).toContain("NIHO事務局が日本語でご案内します");
    expect(mail.text).not.toContain("英語の表示のみ");
    expect(mail.html).toContain('<html lang="ja">');
    expect(links(mail)).toContain(`${SITE}/ja/experiences/sample-tea`);
    expect(links(mail)).toContain(`${SITE}/bookings/open?lang=ja#g=${GRANT}`);
    noEnglishSentence(mail);
  });

  it("確定メール：無料の予約と、予約ページ（grant）が無いときの出し分け", () => {
    const mail = bookingConfirmationEmail({ ...confirmation, totalAmount: 0 }, { siteUrl: SITE, now: NOW });
    expect(mail.text).toContain("無料のご予約が確定しました。お支払いは不要です。");
    expect(mail.text).toContain("合計: 無料");
    expect(mail.text).not.toContain("/bookings");
    expect(mail.text).not.toContain("英語の表示のみ");
  });

  it("確定メール：代理受領（#725）は、販売者がホストで、代金を受け取った者を言う（無料の予約では言わない）", () => {
    const agentSeller = { displayName: "合成ホスト", receivingAgentName: "合成NIHO受領株式会社" };
    const mail = bookingConfirmationEmail({ ...confirmation, agentSeller }, { siteUrl: SITE, now: NOW });
    expect(mail.text).toContain("販売者: 合成ホスト\n代金の受領: 合成NIHO受領株式会社（合成ホストに代わって受領）");
    expect(mail.text).toContain("代金の受領: 合成NIHO受領株式会社（合成ホストに代わって受領）");
    expect(mail.text).not.toContain("NIHO事務局から、開催前に集合場所");
    expect(bookingConfirmationEmail({ ...confirmation, totalAmount: 0, agentSeller }, { siteUrl: SITE, now: NOW }).text).not.toContain("代金の受領");
    expect(bookingConfirmationEmail(confirmation, { siteUrl: SITE, now: NOW }).text).not.toContain("代金の受領");
  });

  it("NIHOサポート予約の販売者・実際のホスト・事務局連絡先を分ける", () => {
    const mail = bookingConfirmationEmail({
      ...confirmation,
      hostDisplayName: "合成NIHO販売者",
      bookingIdentity: { sellerDisplayName: "合成NIHO販売者", providerDisplayName: "合成の主催者", bookingContact: "NIHO_SUPPORT" },
    }, { siteUrl: SITE, now: NOW, bookingPageGrant: GRANT });
    expect(mail.text).toContain("販売者: 合成NIHO販売者\n体験のホスト: 合成の主催者\n予約の連絡先: NIHO事務局");
    expect(mail.text).toContain("予約ページからNIHO事務局へメッセージ");
    expect(mail.text).not.toContain("合成の主催者へメッセージ");
  });

  it("英語のゲストの確定メールは変わらない", () => {
    const mail = bookingConfirmationEmail({ ...confirmation, guestLanguage: "EN", experienceTitle: "Synthetic tea ceremony", hostDisplayName: "Sample Host", guestName: "Sample Guest" }, { siteUrl: SITE, now: NOW, bookingPageGrant: null });
    expect(mail.subject).toBe("Your booking is confirmed: Synthetic tea ceremony, Sat 14 Nov 2026 10:00 AM");
    expect(mail.html).toContain('<html lang="en">');
  });

  it("確認リンクのメール：リンクの grant は fragment だけ", () => {
    const link: BookingLinkEmail = { publicBookingId: confirmation.publicBookingId, guestEmail: "guest@example.com", guestName: "合成 花子", guestLanguage: "JA", experienceTitle: "合成の茶道体験", localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo" };
    const mail = bookingLinkEmail(link, { siteUrl: SITE, bookingPageGrant: GRANT });
    expect(mail.subject).toBe("ご予約の確認リンク：合成の茶道体験（2026年11月14日(土) 10:00）");
    expect(mail.subject).not.toContain(GRANT);
    expect(links(mail).filter((href) => href.includes(GRANT))).toEqual([`${SITE}/bookings/open?lang=ja#g=${GRANT}`]);
    expect(mail.text).toContain("お心当たりがない場合は、このメールを破棄してください。");
    noEnglishSentence(mail);
  });

  it("取消・返金・お断りのお知らせ", () => {
    const cancelled: BookingNoticeEmail = { ...facts, kind: "CANCELLED", cancelledBy: "HOST", reason: "WEATHER", refundAmount: 10_000, totalAmount: 10_000, currency: "JPY" };
    const mail = bookingNoticeEmail(cancelled, { siteUrl: SITE });
    expect(mail.subject).toBe("ご予約がキャンセルされました：合成の茶道体験（2026年11月14日(土) 10:00）");
    expect(mail.text).toContain("天候のため、合成ホストがご予約をキャンセルしました。申し訳ありません。");
    expect(mail.text).toContain("10,000円 の返金を手続きしました");
    noEnglishSentence(mail);
    expect(bookingNoticeEmail({ ...cancelled, refundAmount: 0, totalAmount: 0 }, { siteUrl: SITE }).text).toContain("お支払いはありませんでしたので、返金はありません。");

    const refunded = bookingNoticeEmail({ ...facts, kind: "REFUNDED", amount: 10_000, currency: "JPY" }, { siteUrl: SITE, bookingPageGrant: GRANT });
    expect(refunded.subject).toContain("返金が完了しました");
    expect(refunded.text).toContain("5〜10営業日");
    expect(links(refunded)).toContain(`${SITE}/bookings/open?lang=ja#g=${GRANT}`);
    const bookingIdentity = { sellerDisplayName: "合成販売者", providerDisplayName: "合成ホスト", bookingContact: "PROVIDER" } as const;
    for (const guestLanguage of ["JA", "EN"] as const) {
      for (const notice of [cancelled, { ...facts, kind: "REFUNDED" as const, amount: 10_000, currency: "JPY" }]) {
        const message = bookingNoticeEmail({ ...notice, guestLanguage, bookingIdentity }, { siteUrl: SITE, bookingPageGrant: GRANT });
        expect(message.text).toContain(guestLanguage === "JA" ? "このメールに返信してください" : "Reply to this email");
        expect(message.text).not.toContain("合成ホストへメッセージをお送りください");
        expect(message.text).not.toContain("message 合成ホスト there");
      }
    }

    const declined = bookingNoticeEmail({ ...facts, kind: "REQUEST_DECLINED", message: "規定により取消はできません。" }, { siteUrl: SITE });
    expect(declined.text).toContain("規定により取消はできません。");
    expect(declined.text).toContain("ご予約は引き続き有効です");
  });

  it("前日の集合案内：日本語で、写真は添付、予約ページは英語の表示であることと事務局の連絡先を添える", () => {
    const guide: BookingMeetingGuideEmail = {
      publicBookingId: confirmation.publicBookingId, guestEmail: "guest@example.com", guestName: "合成 花子", guestLanguage: "JA",
      experienceTitle: "合成の茶道体験", localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo",
      collectionOverview: "合成駅の東口", address: "合成県合成市1-2-3", accessInstructions: "", entranceInstructions: "", mapUrl: "https://maps.example/x",
      photoAssetId: "00000000-0000-4000-8000-000000000001", itemsToBring: ["タオル", "飲み物"], weatherPlan: "雨でも開催します", inHostLanguage: false, addressJa: null,
    };
    const mail = bookingMeetingGuideEmail(guide, { siteUrl: SITE, bookingPageGrant: GRANT, photo: new Uint8Array([1, 2, 3]) });
    expect(mail.subject).toBe("集合場所のご案内：合成の茶道体験（2026年11月14日(土) 10:00）");
    expect(mail.text).toContain("集合場所: 合成駅の東口");
    expect(mail.text).toContain("持ち物: タオル、飲み物");
    expect(mail.text).toContain("雨天時の対応：雨でも開催します");
    expect(mail.text).toContain("NIHO事務局が日本語でご案内します");
    expect(mail.attachments?.[0]?.cid).toBe("niho-meeting-place-photo");
    expect(mail.html).toContain('<html lang="ja">');
  });

  it("レビュー依頼：日本語で、投稿ページも日本語で開き、書く言語を選べると言う（#885）", () => {
    const invitation: ReviewInvitationEmail = { providerId: "provider-a", bookingId: "1", guestEmail: "guest@example.com", guestName: "合成 花子", guestLanguage: "JA", experienceTitle: "合成の茶道体験" };
    const mail = reviewInvitationEmail(invitation, { siteUrl: SITE, token: "tok" });
    expect(mail.subject).toBe("ご参加ありがとうございました：合成の茶道体験");
    expect(links(mail)).toEqual([`${SITE}/reviews/write?lang=ja#t=tok`]);
    expect(mail.text).toContain("感想は、日本語でも英語でも書けます。");
    expect(mail.text).not.toContain("英語の表示のみ");
  });

  it("ホスト・事務局のメッセージ：枠は日本語、本文はホストが書いた日本語（無ければ英語）のまま", () => {
    const message = { guestName: "合成 花子", guestLanguage: "JA" as const, hostDisplayName: "合成ホスト", experienceTitle: "合成の茶道体験", english: "See you at the gate.", japanese: "門の前でお会いしましょう。", publicBookingId: confirmation.publicBookingId, localDate: "2026-11-14", localStartTime: "10:00", timeZone: "Asia/Tokyo" };
    const mail = bookingMessageEmail(message, { siteUrl: SITE, bookingPageGrant: GRANT });
    expect(mail.subject).toBe("合成ホストからご予約についてメッセージが届いています：合成の茶道体験（2026年11月14日(土) 10:00）");
    expect(mail.text).toContain("門の前でお会いしましょう。");
    expect(mail.text).not.toContain("See you at the gate.");
    expect(links(mail)).toContain(`${SITE}/bookings/open?lang=ja#g=${GRANT}`);
    expect(mail.text).toContain("NIHO事務局が日本語でご案内します");
    expect(bookingMessageEmail({ ...message, japanese: null }, { siteUrl: SITE, bookingPageGrant: null }).text).toContain("See you at the gate.");
    expect(bookingMessageEmail(message, { siteUrl: SITE, bookingPageGrant: null }).text).not.toContain("/bookings");
    noEnglishSentence(mail);

    const support = supportBookingMessageEmail(message, { siteUrl: SITE, bookingPageGrant: GRANT });
    expect(support.subject).toContain("NIHO事務局からご予約についてメッセージが届いています");
    expect(support.text).toContain("門の前でお会いしましょう。");
  });

  it("質問への返事のメール：日本語の枠と、返信は下のボタンから（事務局には触れない）", () => {
    const mail = questionReplyEmail({ siteUrl: SITE, guestName: "合成 花子", guestLanguage: "JA", hostName: "合成ホスト", experienceTitle: "合成の茶道体験", reply: "Yes, we can.", japanese: "はい、できます。", replyToken: "t".repeat(43), linkTtlDays: 14 });
    expect(mail.subject).toBe("合成ホストからご質問への返信が届きました：合成の茶道体験");
    expect(mail.text).toContain("はい、できます。");
    expect(mail.text).toContain("返信は、下のボタンから送ってください");
    expect(mail.text).toContain("期限は14日です");
    expect(mail.text).not.toContain("事務局");
    expect(links(mail)).toEqual([`${SITE}/questions/reply?lang=ja#t=${"t".repeat(43)}`]);
  });

  it("人物ページへのメッセージの返事のメール（#589）：体験の名前が無くても読める", () => {
    const mail = questionReplyEmail({ siteUrl: SITE, guestName: "合成 花子", guestLanguage: "JA", hostName: "合成", experienceTitle: null, reply: "Hello.", japanese: "こんにちは。", replyToken: "t".repeat(43), linkTtlDays: 14 });
    expect(mail.subject).toBe("合成さんからメッセージの返信が届きました");
    expect(mail.text).toContain("あなたのメッセージに、合成さんが返信しました。");
    expect(mail.text).toContain("こんにちは。");
    expect(mail.text).not.toContain("null");
    expect(links(mail)).toEqual([`${SITE}/questions/reply?lang=ja#t=${"t".repeat(43)}`]);
  });
});

describe("予約のあとのメール：集合場所・窓口・終わった体験（#885）", () => {
  const identity = (bookingContact: "NIHO_SUPPORT" | "PROVIDER") => ({ sellerDisplayName: "合成の販売者", providerDisplayName: "合成ホスト", bookingContact });
  const text = (patch: Partial<BookingConfirmationEmail>, grant: string | null = GRANT) => bookingConfirmationEmail({ ...confirmation, ...patch }, { siteUrl: SITE, now: NOW, bookingPageGrant: grant });

  it("日本語：取消と日付の変更は予約ページで、が先頭。窓口は1つだけ、集合場所の約束はほかの画面と同じ", () => {
    const mail = text({ bookingIdentity: identity("PROVIDER") });
    expect(mail.text).toContain("取消と日付の変更、集合場所のご案内は、予約ページでご確認いただけます。");
    expect(mail.text).toContain("集合場所などのご案内は、準備ができ次第、予約ページに出ます。開始の24時間前にメールでもお送りします（直前のご予約は、すぐお送りします）。前日までに届かないときは、予約ページから合成ホストにお問い合わせください。");
    expect(mail.text).toContain("ご不明な点は、予約ページから合成ホストへメッセージをお送りください。");
    // The email's own address is not offered as another window (replies reach NIHO, not the host).
    expect(mail.text).not.toContain("このメールへの返信はホストではなくNIHO事務局に届きます");
    expect(mail.text).not.toContain("NIHO事務局");
    const office = text({ bookingIdentity: identity("NIHO_SUPPORT") });
    expect(office.text).toContain("前日までに届かないときは、予約ページからNIHO事務局にお問い合わせください。");
    expect(office.text).toContain("ご不明な点は、予約ページからNIHO事務局へメッセージを送るか、このメールに返信してください。");
    expect(office.text).not.toContain("合成ホストにお問い合わせ");
    // The link and the page's address are in the HTML as well.
    expect(mail.html).toContain("予約ページでご確認いただけます");
  });

  it("日本語：ページが無い（リンク無し）ときは、予約ページと言わない", () => {
    const mail = text({ bookingIdentity: identity("PROVIDER") }, null);
    expect(mail.text).not.toContain("予約ページから");
    expect(mail.text).toContain("合成ホストから、開催前に集合場所などのご案内をお送りします。");
  });

  it("日本語：掲載が終わった体験は、体験ページへのリンクをやめ、予約ページで見られると言う", () => {
    const ended = text({ experienceListed: false });
    expect(ended.text).toContain("この体験は、新しいご予約を受け付けていません。ご予約の内容は、予約ページでご確認いただけます。");
    expect(ended.text).not.toContain("体験のページ：");
    expect(ended.html).not.toContain("/experiences/sample-tea");
    expect(text({ experienceListed: false }, null).text).toContain("この体験は、新しいご予約を受け付けていません。");
    expect(text({ experienceListed: true }).text).toContain("体験のページ：");
  });

  it("日本語：取消の条件は、ページと同じ言葉で、結びの文が「このメールに返信」ではない", () => {
    const partial = text({ bookingIdentity: identity("PROVIDER"), cancellationWindowMinutesBeforeStart: 2_880, cancellationRefundBasisPoints: 5_000 });
    expect(partial.text).toContain("までのキャンセルは50%を返金します。それ以降は、予約ページからキャンセルを依頼できます。");
    expect(partial.text).not.toContain("このメールに返信");
  });
});
