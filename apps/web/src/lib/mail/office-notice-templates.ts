import type { ClaimedOfficeNotice } from "@niho-experience/experience-store";
import { absolute, mail, oneLine, type MailBlock, type RenderedMail } from "@/lib/mail/templates";

/*
 * 事務局への知らせ (#711, docs/host-operations.md): the notice to the office's mailbox the first time a host's page is
 * published and the first time its bookings open. Public names and the experience's title only: no guest, no owner address.
 */
export function officeNoticeEmail(notice: ClaimedOfficeNotice, options: { readonly siteUrl: string }): RenderedMail {
  if (notice.kind === "PROVIDER_CLOSED") {
    const name = oneLine(notice.hostName);
    const listings: (readonly [string, string])[] = notice.channelListings.length === 0
      ? [["外部掲載", "登録なし"]]
      : notice.channelListings.map((listing) => {
        const option = listing.externalOptionId ? ` / option ${oneLine(listing.externalOptionId)}` : "";
        return [oneLine(listing.site), `account ${oneLine(listing.accountRef)} / ${oneLine(listing.productId)} / ${oneLine(listing.externalProductId)}${option}`];
      });
    return mail(`【ホスト閉鎖】${name}`, [
      { kind: "p", text: "ホストが閉じられました。外部サイトの今後の枠を閉じ、予約通知の宛先を事務局へ引き継いでください。" },
      { kind: "facts", rows: [["ホスト", name], ...listings] },
      { kind: "link", lead: "対象ホストの掲載先を開き、停止を確認してください。", label: "外部サイト管理を開く", href: absolute(options.siteUrl, `/admin/channels?providerId=${encodeURIComponent(notice.providerId)}`) },
    ], "ja");
  }
  if (notice.kind === "CLOSED_PROVIDER_EXTERNAL_RESERVATION") {
    const name = oneLine(notice.hostName);
    const reservation = notice.externalReservation;
    const target = reservation
      ? `${oneLine(reservation.site)} / account ${oneLine(reservation.accountRef)} / ${oneLine(reservation.productId)} / ${oneLine(reservation.externalProductId)}${reservation.externalOptionId ? ` / option ${oneLine(reservation.externalOptionId)}` : ""}`
      : "外部掲載（詳細は管理画面で確認）";
    return mail(`【閉鎖ホストの外部予約】${name}`, [
      { kind: "p", text: "閉じたホストに外部サイトから有効な予約が入りました。事務局で対応してください。" },
      { kind: "facts", rows: [
        ["ホスト", name],
        ["掲載", target],
        ["開始", reservation?.sourceStartAtUtc ?? "管理画面で確認"],
        ["状態", reservation?.status ?? "有効"],
      ] },
      { kind: "link", lead: "対象ホストの掲載先を開き、予約を確認してください。", label: "外部サイト管理を開く", href: absolute(options.siteUrl, `/admin/channels?providerId=${encodeURIComponent(notice.providerId)}`) },
    ], "ja");
  }
  const page = notice.kind === "FIRST_PAGE_PUBLISHED";
  const name = oneLine(notice.hostName);
  const blocks: MailBlock[] = [
    { kind: "p", text: page ? "ホストが初めてページを公開しました。" : "ホストが初めて予約の受付を始めました。" },
    {
      kind: "facts",
      rows: [
        ["ホスト", notice.hostNameEn ? `${name}（${oneLine(notice.hostNameEn)}）` : name],
        ["登録の経路", notice.route === "SELF" ? "自分で登録" : "事務局"],
        ["体験", notice.experienceTitle ? oneLine(notice.experienceTitle) : "（題なし）"],
      ],
    },
    { kind: "link", lead: "ホストの一覧（公開と受付の状態・運営停止）：", label: "ホストの一覧を開く", href: absolute(options.siteUrl, "/admin/hosts") },
    { kind: "p", text: "内容に問題があれば、ホストの一覧から運営停止できます。このメールへの返信は相手には届きません。" },
  ];
  return mail(page ? `【初めての公開】${name}` : `【初めての予約受付】${name}`, blocks, "ja");
}
