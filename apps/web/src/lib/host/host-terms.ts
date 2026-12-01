/*
 * ホスト規約 (Epic #700, #708): what a person agrees to when they register as a host by themselves (EXPERIENCE_HOST_SELF_REGISTRATION_ENABLED).
 * The version goes to the store with the registration (`hostTermsVersion`, kept with the time of the agreement), so a later
 * change of the wording is a new version that people agree to again. Plain text here, so the page and the tests read one source.
 *
 * Registration terms were approved in #700. The two sales plans and their separate agreements are defined in #739.
 */
import { HOST_PROVIDER_OWNER_LIMIT } from "@niho-experience/experience-store";

export const HOST_TERMS_VERSION = "host-registration-2026-11-30-v2";

/**
 * 規約の「改定日」の言い方（#890 10）：版の文字列（`host-registration-…`）は画面に出さず、日付で言う。版は同意の記録とAPIの照合にだけ使う。
 * 版が日付を含まなければ（読めなければ）null。
 */
export function hostTermsRevisedLabel(version: string = HOST_TERMS_VERSION): string | null {
  const found = /(\d{4})-(\d{2})-(\d{2})/.exec(version);
  return found ? `${found[1]}年${Number(found[2])}月${Number(found[3])}日` : null;
}

export interface HostTermsSection {
  readonly id: string;
  readonly title: string;
  readonly points: readonly string[];
}

export const HOST_TERMS_SECTIONS: readonly HostTermsSection[] = [
  {
    id: "scope",
    title: "この規約について",
    points: [
      "NIHO Travel に、ホストとして体験のページを載せる人（個人・会社・お店・団体）に向けた規約です。登録にあたって、内容に同意していただきます。",
      `ホストは、NIHO アカウントでログインして登録します。登録できるホストは、1 つの NIHO アカウントにつき ${HOST_PROVIDER_OWNER_LIMIT} つまでです。`,
    ],
  },
  {
    id: "publishing",
    title: "公開と、公開後の確認",
    points: [
      "体験のページは、公開の前に NIHO の審査はありません。必要なことがそろえば、ホストが自分で公開できます。",
      "公開したあと、NIHO が内容を確かめ、この規約や法令に合わないときは、ホストに知らせたうえでページを止めることがあります。旅行者の安全にかかわるときは、先に止めます。",
      "ホストは、いつでも自分でページや予約の受付を止められます。受け付けた予約は、そのまま残ります。",
    ],
  },
  {
    id: "content",
    title: "掲載する内容と権利",
    points: [
      "題・説明・写真・料金・取消条件など、掲載する内容が正確であることは、ホストの責任です。実際と違う内容、ない実績やレビューを載せてはいけません。",
      "写真・文章・ロゴは、掲載する権利があるものだけを使います。写っている人や権利を持つ人から、掲載の許諾を得てください。",
      "ホストは、掲載した内容を NIHO Travel とその紹介（検索・一覧・SNS など）で使うことを許諾します。",
    ],
  },
  {
    id: "name",
    title: "掲載名",
    points: [
      "本名でも、屋号・活動名でもかまいません。会社・お店・団体として載せるときは、その名前で載せる権利があることが必要です。",
      "NIHO や事務局を名乗る名前、ほかの人や団体になりすます名前は使えません。",
    ],
  },
  {
    id: "fees",
    title: "予約の受付と受取口座",
    points: [
      "登録と、体験のページの公開は無料です。",
      "予約の受付を始めるときは、独立販売10%またはNIHOサポート15%を選び、販売プランの条件に別途同意していただきます。独立販売ではホスト自身のStripe口座が必要です。NIHOサポートではパナソニックホールディングス株式会社が販売し、報酬の受取手続きは事務局が案内します。",
    ],
  },
  {
    id: "contact",
    title: "連絡用のメールアドレス",
    points: [
      "予約や相談の知らせは、登録した連絡用のメールアドレスに届きます。確認のメールのリンクを開くと、アドレスが使えるようになります。",
      "アドレスの確認が済むまで、体験のページは公開できません。変更は、設定の「通知」からできます。",
    ],
  },
  {
    id: "privacy",
    title: "個人情報の扱い",
    points: [
      "予約した人の名前や連絡先は、その予約への対応のためだけに使います。ほかの目的に使ったり、第三者に渡したりしてはいけません。",
      "NIHO は、ホストの登録情報（NIHO アカウント、掲載名、連絡用のメールアドレス）を、運営と安全のために扱います。詳しくは、プライバシーポリシーをご覧ください。",
    ],
  },
  {
    id: "prohibited",
    title: "してはいけないこと",
    points: [
      "法令に反する体験や、参加する人の安全を軽んじる体験を載せること。",
      "特定の人を差別したり、傷つけたりする内容を載せること。",
      "手数料を避けるために、予約した人を NIHO Travel の外の支払いへ誘うこと。",
      "ほかの人になりすますこと、サイトへ不正にアクセスすること。",
    ],
  },
  {
    id: "changes",
    title: "停止と変更",
    points: [
      "この規約に反するとき、NIHO は、ページや予約の受付、ホストの利用を止めることがあります。",
      "規約を変えるときは、新しい版をお知らせし、続けて使う前にもう一度同意していただきます。",
    ],
  },
];
