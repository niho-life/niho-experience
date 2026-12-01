import { BUSINESS_GUIDE, n } from "@/lib/group-inquiry-guide";
import { INDEPENDENT_RATE, NIHO_SUPPORT_PAYOUT_TIMING, NIHO_SUPPORT_RATE, SALES_PLAN_BASIS_POINTS } from "./sales-plan-facts";

/*
 * 日本語サイトの「ご利用の案内」「体験を載せる（/ja/host）」「相談のページの案内」の文面 (#565, 親 #561)。
 * 日本語サイトは英語の訳ではなく独自の構成を持つ。数字は、すでに確認済みの値だけを使う:
 *  - 販売プランは今の2つ（NIHOサポート 15%・独立販売 10%）。事実は docs/experience-sales-plans.md・experience-sales-terms.md と揃える。ホスト募集のページの文面は lib/host-recruit.ts（#889）。
 *  - 相談の料金の考え方は、法人・学校のページと同じ定数（lib/group-inquiry-guide.ts）から読む。
 * 全商品に共通の保証（「必ず実施」「24時間前まで無料」など）は書かない（#538）。実績・事例・利用者の声も書かない。
 */

/** NIHO の手数料率（決済手数料込み）。出どころは `./sales-plan-facts`（ここからも読める）。 */
export { SALES_PLAN_BASIS_POINTS };

export interface TitledText { readonly title: string; readonly body: string }

export const USAGE_PAGE = {
  metaTitle: "ご利用の案内",
  metaDescription: "参加する方と、体験を提供する方への案内。取消、実施できないとき、天気、連絡とお支払いについて。",
  eyebrow: "good to know",
  title: "ご利用の案内",
  sub: "参加する方と、体験を提供する方へ。",
  guestsTitle: "参加する方へ",
  guests: [
    { title: "取消について", body: "無料で取消できる期限は、体験ごとに違います。予約の画面と、確認のメールに書いてあります。" },
    { title: "実施できないとき", body: "主催者の都合で実施できないときは、料金をお返しします。" },
    { title: "天気について", body: "外を歩く体験は、中止を判断する時刻と、中止のときの扱いを、体験のページに載せています。" },
    { title: "連絡とお支払い", body: "日にちの変更や領収書は、予約の確認メールからご連絡ください。" },
  ] satisfies readonly TitledText[],
  hostsTitle: "体験を提供する方へ",
  hosts: [
    { title: "売り方は、体験ごとに選べます", body: `独立販売（${INDEPENDENT_RATE}）かNIHOサポート（${NIHO_SUPPORT_RATE}）を、体験ごとに選べます。手数料は決済手数料を含み、予約が入ったときだけかかります。登録と公開は無料です。` },
    { title: "窓口は、売り方で決まります", body: "独立販売では、問い合わせ・日程変更・取消・返金をあなたが受け持ちます。NIHOサポートでは、事務局が受け持ちます。" },
    { title: "取消の扱いは、体験ごとに決めます", body: "期限と、期限を過ぎたときの扱いを、体験ごとに決めて載せます。" },
    { title: "お金が届く日", body: `独立販売は、あなたのStripeの設定のとおりです。NIHOサポートは、${NIHO_SUPPORT_PAYOUT_TIMING}です。` },
  ] satisfies readonly TitledText[],
} as const;

export interface ConciergeExample { readonly title: string; readonly body: string; readonly href: string | null }

export const CONCIERGE_INTRO = {
  eyebrow: "ask the town",
  title: "載っていないことも、相談できます。",
  lead: "目的と人数を聞かせてください。合いそうな人と場をお伝えします。はじめのご相談は無料です。",
  cta: "相談を送る",
  examplesTitle: "たとえば、こんな相談",
  examples: [
    { title: "学校の探究・校外学習", body: "班別行動の取材先、働く大人との対話、雨の日の拠点。", href: "/ja/schools" },
    { title: "会社のチームで過ごす一日", body: "会議の場所、食事、街の人との時間をひとつの窓口で。", href: "/ja/business" },
    { title: "生活者の声を聞きたい", body: "条件に合う暮らし手を集めた、食卓でのヒアリング。", href: "/ja/business" },
    { title: "人を探している", body: "講師、職人、書き手、撮影に協力してくれる人。", href: "/ja/people" },
    { title: "特別な日を貸切で", body: "記念日、家族の集まり、遠くから来る友人を迎える日。", href: null },
    { title: "移住や開業を考えている", body: "先に越してきた人、店を始めた人に話を聞く。", href: null },
  ] satisfies readonly ConciergeExample[],
  stepsTitle: "進め方",
  steps: [
    { title: "相談を送る", body: "下のフォームから。決まっていないことは空欄のままで大丈夫です。" },
    { title: "お話をうかがう", body: `電話などで、${n("freeConsultMinutes")}ほど。ここまでは無料です。` },
    { title: "内容と料金をご案内", body: "企画や調整が必要なときは、内容とお見積りをお送りします。進めるかどうかは、それを見て決めてください。" },
    { title: "当日まで", body: "ホストとの調整とお支払いの窓口は、事務局がまとめて担当します。" },
  ] satisfies readonly TitledText[],
  feesTitle: BUSINESS_GUIDE.feesTitle,
  fees: BUSINESS_GUIDE.fees,
  formTitle: "相談を送る",
} as const;
