import type { ReactNode } from "react";
import { HostIcon } from "./HostIcon";
import { hostActionClass } from "./host-ui";

/** ホスト画面から NIHO へ問い合わせる宛先と件名（#864）。件名はこれまでと同じ。 */
export const HOST_CONTACT_EMAIL = "info@niho.life";
export const HOST_CONTACT_SUBJECT = "NIHO Travel ホスト";

/** 予約番号として本文に入れてよい形: 予約の公開 ID（UUID）。名前・メールアドレス・電話番号は、この形にならないので入らない。 */
const BOOKING_NUMBER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 問い合わせの `mailto:`。予約番号を渡すと本文の先頭に「予約番号: …」が入る。
 * 氏名・メールアドレス・電話番号は入れない。予約番号（UUID）の形でないもの（名前や連絡先が紛れた値）は黙って入れない。
 */
export function hostContactHref({ bookingId }: { bookingId?: string | null } = {}): string {
  const query = [`subject=${encodeURIComponent(HOST_CONTACT_SUBJECT)}`];
  const number = bookingId?.trim();
  if (number && BOOKING_NUMBER.test(number)) query.push(`body=${encodeURIComponent(`予約番号: ${number}\r\n\r\n`)}`);
  return `mailto:${HOST_CONTACT_EMAIL}?${query.join("&")}`;
}

/**
 * 「NIHOに問い合わせ」（#864）。メールの下書きを開く。ホスト画面の問い合わせは、すべてこれにする。
 *
 * ```tsx
 * <HostContactLink />                                  // 文字のリンク（既定）
 * <HostContactLink bookingId={thread.booking?.site ? thread.booking.id : null} />    // 予約の画面: 本文に予約番号が入る
 * <HostContactLink className={MENU_ROW} onClick={close}>   // 行の形（メニュー）: 中身は呼び出し側が決める
 *   <MenuIcon name="messages" /><span>ヘルプ・問い合わせ</span>
 * </HostContactLink>
 * ```
 */
export function HostContactLink({ bookingId, className, children, onClick }: {
  /** 予約番号（旅行者にも見える公開の番号）。氏名・連絡先は渡さない。 */
  bookingId?: string | null;
  /** 既定は文字のリンク（`hostActionClass("link")`）。 */
  className?: string;
  /** 既定は「NIHOに問い合わせ」と外へ出る印。 */
  children?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <a href={hostContactHref({ bookingId })} onClick={onClick} className={className ?? hostActionClass("link")}>
      {children ?? <>NIHOに問い合わせ<HostIcon name="external" className="size-4" /></>}
    </a>
  );
}
