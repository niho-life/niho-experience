import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { hostAddressConfirmationEmail, hostAgentPayoutAccountEmail, hostBookingEmail, hostPayoutAccountEmail, hostInvitationEmail, hostNotificationEmail, hostTeamInvitationEmail } from "./host-templates";
import { hostPushEventFromOutbox } from "@/lib/host/push/outbox";
import { HOST_NOTIFICATION_TOPICS } from "@niho-experience/experience-store";

/** The hosts' emails (#194): Japanese, the push's words, nothing more. Synthetic data only. */
const SITE = "https://experience.example";
const ota = {
  providerId: "provider-a", kind: "CANCELLATION" as const, experienceTitle: "Synthetic <tea>", startsAt: "2026-11-14T01:00:00.000Z", seats: 2,
  ota: { site: "GetYourGuide", change: "CANCELLED" as const }, guestName: "Synthetic\nGuest <b>", productId: "tea",
  url: "/host/bookings?ota=4f1c2b3a-5d6e-4f70-8a91-b2c3d4e5f607&providerId=provider-a", tag: "ota-4f1c2b3a-5d6e-4f70-8a91-b2c3d4e5f607",
};

describe("host emails", () => {
  it("keeps the target provider in the day-before summary's booking link", () => {
    const event = hostPushEventFromOutbox({
      id: "1", providerId: "provider-b", topic: HOST_NOTIFICATION_TOPICS.dayBeforeSummary,
      payload: { v: 1, localDate: "2026-11-09", bookingCount: 2, participantCount: 4 },
      attempts: 1, createdAt: "2026-11-08T09:00:00.000Z",
    }, Date.parse("2026-11-08T09:00:00.000Z"));
    expect(event.ok).toBe(true);
    if (!event.ok) throw new Error("Synthetic summary did not produce an event");
    const mail = hostNotificationEmail(event.event, { siteUrl: SITE });
    expect(mail.text).toContain(`${SITE}/host/bookings?providerId=provider-b`);
    expect(mail.html).toContain(`href="${SITE}/host/bookings?providerId=provider-b"`);
  });
  it("names whom a message is addressed to in the subject and has no experience line (#608)", () => {
    const parsed = hostPushEventFromOutbox({
      id: "1", providerId: "provider-a", topic: HOST_NOTIFICATION_TOPICS.guestQuestion,
      payload: { v: 1, threadId: "00000000-0000-4000-8000-0000000000aa", messageId: "00000000-0000-4000-8000-000000000101", experienceTitle: "人物ページから", personName: "高浜拓也", toMemberId: "hst_0123456789abcdef0123456789abcdef" },
      attempts: 1, createdAt: "2026-11-08T09:00:00.000Z",
    }, Date.parse("2026-11-08T09:00:00.000Z"));
    if (!parsed.ok) throw new Error("Synthetic message did not produce an event");
    const mail = hostNotificationEmail(parsed.event, { siteUrl: SITE });
    expect(mail.subject).toBe("高浜拓也さんあてにメッセージが届きました");
    expect(mail.text).not.toContain("人物ページから");
    expect(mail.text).toContain(`${SITE}/host/messages?thread=00000000-0000-4000-8000-0000000000aa&providerId=provider-a`);
  });
  it("words an OTA cancellation as its push, escaped, with where to handle it", () => {
    const mail = hostBookingEmail(ota, { siteUrl: SITE });
    expect(mail.subject).toBe("GetYourGuide の予約が取り消されました：Synthetic <tea> 11/14（土）10:00");
    expect(mail.text).toContain("GetYourGuide の予約が取り消されました。");
    expect(mail.text).toContain("予約者: Synthetic Guest <b> 様");
    expect(mail.text).toContain("取消・返金・予約者とのやりとりは GetYourGuide で行ってください。");
    expect(mail.html).toContain("Synthetic &lt;tea&gt;");
    expect(mail.html).toContain("Synthetic Guest &lt;b&gt; 様");
    expect(mail.html).not.toContain("<b>");
    expect(mail.html).toContain(`href="${SITE}/host/bookings?ota=4f1c2b3a-5d6e-4f70-8a91-b2c3d4e5f607&amp;providerId=provider-a"`);
  });

  it("words a request that needs an assignee: where 対応する is, and that it is not an approval or a payment (#535)", () => {
    const mail = hostBookingEmail({
      providerId: "provider-a", kind: "NEW_BOOKING", assignment: { occurrenceId: "occ-1" }, productId: "tea", experienceTitle: "Synthetic <walk>",
      startsAt: "2026-11-14T01:00:00.000Z", seats: 2, url: "/host/bookings?booking=b1&providerId=provider-a", tag: "assign-x",
    }, { siteUrl: SITE });
    expect(mail.subject).toBe("担当を募集中の申込：Synthetic <walk> 11/14（土）10:00");
    expect(mail.text).toContain("「対応する」を押してください");
    expect(mail.text).toContain("先に押した1人が担当になります");
    expect(mail.text).toContain("承認・支払いの案内・予約の確定は NIHO が行います");
    expect(mail.text).toContain("人数: 2名");
    expect(mail.text).not.toContain("予約者:");
    expect(mail.html).toContain("Synthetic &lt;walk&gt;");
    expect(mail.html).toContain(`href="${SITE}/host/bookings?booking=b1&amp;providerId=provider-a"`);
  });

  it("words this site's cancellation without a site or a guest", () => {
    const mail = hostBookingEmail({ providerId: "provider-a", kind: "CANCELLATION", experienceTitle: "Synthetic walk", startsAt: "2026-11-14T01:00:00.000Z", seats: 1, url: "/host/bookings?booking=b1&providerId=provider-a", tag: "cancellation-b1" }, { siteUrl: SITE });
    expect(mail.subject).toBe("予約が取り消されました：Synthetic walk 11/14（土）10:00");
    expect(mail.text).toContain("このサイトで受けた予約が取り消されました。");
    expect(mail.text).toContain("予約: 体験サイト");
    expect(mail.text).not.toContain("予約者:");
    expect(mail.text).not.toContain("で行ってください");
  });

  it("emails the host about a guest's date change with only the old and new times", () => {
    const parsed = hostPushEventFromOutbox({
      id: "1", providerId: "provider-a", topic: HOST_NOTIFICATION_TOPICS.bookingChanged,
      payload: {
        v: 1, bookingId: "00000000-0000-4000-8000-000000000123", experienceTitle: "Synthetic walk",
        startsAt: "2026-12-10T08:00:00.000Z", previousStartsAt: "2026-12-03T09:00:00.000Z", seats: 1,
      },
      attempts: 1, createdAt: "2026-11-30T09:00:00.000Z",
    }, Date.parse("2026-11-30T09:00:00.000Z"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("Synthetic booking change did not produce an event");
    const mail = hostBookingEmail(parsed.event, { siteUrl: SITE });
    expect(mail.text).toContain("予約者が予約日時を変更しました。");
    expect(mail.text).toContain("日時（変更前 → 変更後）");
    expect(mail.text).toContain("12/3（木）18:00 → 12/10（木）17:00");
    expect(mail.text).toContain(`${SITE}/host/bookings?booking=00000000-0000-4000-8000-000000000123&providerId=provider-a`);
    expect(mail.text).not.toContain("予約者:");
    expect(mail.text).not.toContain("金額");
  });

  it("puts the confirmation token in the fragment only, with its end in Japan time", () => {
    const mail = hostAddressConfirmationEmail({ siteUrl: SITE, token: "tok_EN-123", expiresAt: "2026-11-01T06:05:00.000Z" });
    expect(mail.subject).toBe("通知の宛先の確認");
    expect(mail.text).toContain(`${SITE}/host/notification-email#t=tok_EN-123`);
    expect(mail.text).toContain("11/1 15:05 まで、1 回だけ使えます");
    expect(mail.html).toContain('<html lang="ja">');
  });

  it("words the registration's own confirmation as the registration's: thanks, what it opens, 24 hours, and the same token rules (#890)", () => {
    const mail = hostAddressConfirmationEmail({ siteUrl: SITE, token: "tok_EN-123", expiresAt: "2026-11-02T06:05:00.000Z", purpose: "registration" });
    expect(mail.subject).toBe("ホスト登録ありがとうございます：連絡先の確認");
    expect(mail.text).toContain("ホスト登録ありがとうございます。");
    expect(mail.text).toContain("下のボタンで連絡先を確認すると、体験のページを公開できます。");
    expect(mail.text).toContain("11/2 15:05 まで、1 回だけ使えます");
    // The token is in the fragment only; nothing changes unless the link is opened.
    expect(mail.text).toContain(`${SITE}/host/notification-email#t=tok_EN-123`);
    expect(mail.text).not.toContain("?t=tok_EN-123");
    expect(mail.text).toContain("心当たりがなければ、このメールは無視してください。何も変わりません。");
    // The ordinary one (a change in 設定 › 通知) is as it was.
    expect(hostAddressConfirmationEmail({ siteUrl: SITE, token: "tok_EN-123", expiresAt: "2026-11-02T06:05:00.000Z" }).subject).toBe("通知の宛先の確認");
  });
});

describe("team invitation email (#636)", () => {
  const TOKEN = "teamInviteToken".padEnd(43, "Q");
  const base = { siteUrl: "https://experience.example.test", token: TOKEN, expiresAt: "2026-12-02T00:00:00.000Z" };

  it("carries the token in the URL fragment only, with the provider's name when it has one", () => {
    const named = hostTeamInvitationEmail({ ...base, providerDisplayName: "合成ファーム" });
    expect(named.subject).toBe("「合成ファーム」のメンバーへのご招待");
    expect(named.text).toContain("NIHO Travel のホスト「合成ファーム」のメンバー（スタッフ、担当：すべての体験）として招待されました。");
    expect(named.text).toContain("スタッフ（担当：すべての体験）は、開催枠の編集、予約の確認、予約者への返信ができます。");
    expect(named.text).toContain(`https://experience.example.test/host/auth/team-invite#t=${TOKEN}`);
    expect(named.html).toContain(`https://experience.example.test/host/auth/team-invite#t=${TOKEN}`);
    expect(named.text).not.toContain(`?t=${TOKEN}`);
    expect(named.text).not.toContain(`/team-invite/${TOKEN}`);
    expect(named.html).toContain("NIHO アカウントでログインして参加する");
    expect(named.text).toContain("1 回だけ使えます");
    expect(named.text).toContain("最初にリンクを開いたブラウザで続けてください。");
    expect(named.text).toContain("心当たりがなければ、このメールは無視してください。");
    expect(named.text).not.toContain("アカウントが無ければ");
    for (const body of [named.text, named.html]) {
      expect(body).toContain("NIHO アカウントをお持ちでない方は、ログインの画面で作れます。");
      expect(body).toContain("「このまま接続する」を選んでください。");
    }
  });

  it("says a generic provider when the office has no name on record", () => {
    for (const providerDisplayName of [null, "  "]) {
      const anonymous = hostTeamInvitationEmail({ ...base, providerDisplayName });
      expect(anonymous.subject).toBe("NIHO Travel のホストからメンバーへのご招待");
      expect(anonymous.text).toContain("NIHO Travel のホストに、メンバー（スタッフ、担当：すべての体験）として招待されました。");
    }
  });
});

describe("host invitation email (#696)", () => {
  it("tells people without a NIHO account how to make one and which button to choose at NIHO's confirmation, in text and HTML", () => {
    const invitation = hostInvitationEmail({ siteUrl: "https://experience.example.test", token: "hostInviteToken".padEnd(43, "Q"), expiresAt: "2026-12-02T00:00:00.000Z" });
    expect(invitation.subject).toBe("NIHO Travel ホストへのご招待");
    expect(invitation.text).toContain("NIHO アカウントをお持ちの方は、いつも使っているログインの方法でお願いします。");
    for (const body of [invitation.text, invitation.html]) {
      expect(body).toContain("NIHO アカウントをお持ちでない方は、ログインの画面で作れます。");
      expect(body).toContain("いつもと別の方法を選んでいませんか？");
      expect(body).toContain("「このまま接続する」を選んでください。");
    }
  });
});

describe("payout account email (#710)", () => {
  it("says only that more information is needed and links to 設定 › 受取口座, never into Stripe", () => {
    const mail = hostPayoutAccountEmail({ siteUrl: SITE, providerId: "provider-a" });
    expect(mail.subject).toBe("受取口座に追加の情報が必要です");
    expect(mail.text).toContain("Stripe で、受取口座の追加の情報の入力が必要になりました。");
    expect(mail.text).toContain(`${SITE}/host/settings?providerId=provider-a#settings-payout`);
    expect(mail.text).not.toContain("stripe.com");
    expect(mail.html).toContain('<html lang="ja">');
  });
});

describe("agent payout account email (#725)", () => {
  it("says a payout waits for an account and links to 設定 › 受取口座, with no amount, booking or Stripe link", () => {
    const mail = hostAgentPayoutAccountEmail({ siteUrl: SITE, providerId: "provider-a" });
    expect(mail.subject).toBe("売上の送金に、受取口座の登録が必要です");
    expect(mail.text).toContain(`${SITE}/host/settings?providerId=provider-a#settings-payout`);
    expect(mail.text).not.toMatch(/stripe\.com|円|¥/);
    expect(mail.html).toContain('<html lang="ja">');
  });
});
