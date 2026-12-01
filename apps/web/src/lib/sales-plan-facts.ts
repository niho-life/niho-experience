/*
 * 販売プランの数字と言葉の出どころ（#891）。ホスト画面（2枚の表・条件の箇条書き・確認・同意の要約）も、ホスト募集のページ（/host・/ja/host）も、
 * 日本語の案内のページも、ここから読む。同じ数字（15%・10%・8,500円・9,000円）や「翌月15日」を、別々の場所に書かない。
 * 事実の出どころは docs/experience-sales-plans.md（担当範囲・報酬・料率）と docs/provider-seller-disclosure.md（販売者表示）。
 */

/** NIHO の手数料率（決済手数料込み）。docs/experience-sales-plans.md の2プラン。 */
export const SALES_PLAN_BASIS_POINTS = { support: 1500, independent: 1000 } as const;

/** 料率の表記（例：15%）。 */
export const ratePercent = (basisPoints: number): string => `${basisPoints / 100}%`;
export const NIHO_SUPPORT_RATE = ratePercent(SALES_PLAN_BASIS_POINTS.support);
export const INDEPENDENT_RATE = ratePercent(SALES_PLAN_BASIS_POINTS.independent);

/** NIHOサポートの報酬が届く日（docs/experience-sales-plans.md）。 */
export const NIHO_SUPPORT_PAYOUT_TIMING = "開催した月の翌月15日";

/** 1万円の予約の手取り（決済手数料こみの料率を引いた残り。返金なし）。 */
export const EXAMPLE_AMOUNT_YEN = 10_000;
export const receivedYen = (basisPoints: number): number => Math.floor(EXAMPLE_AMOUNT_YEN * (10_000 - basisPoints) / 10_000);
export const NIHO_SUPPORT_EXAMPLE_YEN = receivedYen(SALES_PLAN_BASIS_POINTS.support);
export const INDEPENDENT_EXAMPLE_YEN = receivedYen(SALES_PLAN_BASIS_POINTS.independent);

/** 独立販売で公開される、販売者の情報（docs/provider-seller-disclosure.md）。法人・事業者は運営責任者名も。 */
export const INDEPENDENT_DISCLOSURE_TEXT = "名前・所在地・電話番号・メールアドレス（法人・事業者は運営責任者名も）";
