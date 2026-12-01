import { blockerNames, publicationStatusLabel, splitBlockers, type PublicationStatus } from "./publication-stages";

/*
 * 体験の一覧のカード（#841）。写真の上に状態（文字つき）、下に体験名と1行。下書きは「あと2項目で公開できます」。
 * 公開中で、保存した変更がまだページに出ていないときは「未反映の変更あり」を必ず文字で出す。
 */

export interface ListProduct {
  readonly status: PublicationStatus;
  readonly bookingOpen?: boolean;
  readonly publicationNeedsUpdate: boolean;
  readonly publicationBlockers: readonly string[];
  readonly pageBlockers?: readonly string[];
  readonly bookingBlockers?: readonly string[];
  readonly unitAmount: number;
}

export type ListTone = "live" | "draft" | "warn" | "stop";

export interface ListCard {
  readonly statusLabel: string;
  readonly tone: ListTone;
  /** 公開中で、保存した変更（または予約の条件）がまだ公開ページに出ていない。 */
  readonly unreflected: boolean;
  /** The line under the name. */
  readonly note: string;
}

export function adultPriceLabel(unitAmount: number): string {
  return unitAmount === 0 ? "大人1人 無料" : `大人1人 ¥${unitAmount.toLocaleString("ja-JP")}`;
}

export function listCard(product: ListProduct): ListCard {
  const bookingOpen = product.bookingOpen ?? product.status === "PUBLISHED";
  const unreflected = product.status === "PUBLISHED" && (product.publicationNeedsUpdate || (bookingOpen && product.publicationBlockers.length > 0));
  const tone: ListTone = product.status === "PUBLISHED" ? "live" : product.status === "DRAFT" ? "draft" : product.status === "RESTART_REQUIRED" ? "warn" : "stop";
  let note = adultPriceLabel(product.unitAmount);
  if (product.status === "DRAFT") {
    const left = blockerNames(splitBlockers(product).page).length;
    note = left > 0 ? `あと${left}項目で公開できます` : "公開できます";
  }
  return { statusLabel: publicationStatusLabel(product.status, bookingOpen), tone, unreflected, note };
}
