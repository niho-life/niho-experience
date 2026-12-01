import type { EditorItem } from "./publication-editor-items";
import type { PublicationStatus } from "./publication-stages";

/*
 * 編集の下の帯の1行「保存すると何が起きるか」（#841）。項目ごとの保存の経路と、いまの公開の状態から言葉を選ぶ。
 * 経路はコードで確かめたもの（docs/host-publication.md「公開条件と保存」、`saveDraft`・`saveSaleTerms` in
 * packages/experience-store/src/experience-publication.ts、`useHostBookingGuide`・`useProductClassification`・`useProductMemberSelection`）：
 * - 原稿・写真の並び・アドレス・言語・料金（大人）は下書きを PATCH する。公開中で、公開条件の不足が無ければ、その場で新しい公開版になる（すぐ反映）。不足が残れば下書きに残り、「未反映の変更」になる。
 * - 人数・取消条件・子ども料金・枠別料金は販売条件の保存。予約の受付中で不足が無いときだけ新しい販売版になる（次の予約から。確定済みの予約は変わらない）。
 * - 集合案内は別の API。公開ページには出ず、予約が確定したときの案内に写す。まだ案内を持たない確定済みの予約へは、保存のたびに写す（初めての保存で、開催前の予約すべてに届く）。
 *   すでに案内を持つ予約は、後の編集で変わらない（`guest-meeting-guides.ts` の `saveForProduct`・`snapshotGuestMeetingGuide`、どちらも `ON CONFLICT DO NOTHING`）。
 * - 分類・体験に出すメンバーも別の API。公開中ならすぐ読まれる。
 * - 写真の追加は即保存。公開ページへは、あとの「保存」で出る。
 * 言葉は画面の都合で増やさず、ここだけで決める。
 */

export interface SaveEffectInput {
  readonly item: EditorItem;
  readonly status: PublicationStatus;
  /** 予約の受付中（`bookingOpen`）。 */
  readonly bookingOpen: boolean;
  /** 保存済みの内容に、新しい公開版を作れない理由が残っている（予約の受付中は page と booking の両方、それ以外は page だけ）。 */
  readonly blocked: boolean;
  /** 販売条件が一度でも保存されている。最初は人数と取消条件がそろうまで、このタブを閉じるまで残る（sessionStorage。閉じると消える）。 */
  readonly saleTermsSaved: boolean;
  /** 写真を追加済みで、公開ページへはまだ出していない（公開中のとき）。 */
  readonly photosAddedUnpublished?: boolean;
  /** 集合案内: まだ一度も保存していない（保存すると、開催前で確定済みの予約すべてに、この案内が届く）。 */
  readonly guideFirstSave?: boolean;
}

/** 集合案内の保存の前に言う1行。初めての保存と、2回目以降で、届く先が違う。 */
export function guideSaveEffect(firstSave: boolean): string {
  return firstSave
    ? "保存すると、開催前で確定済みの予約と、これから確定する予約に、この案内を使います。公開ページには出ません"
    : "保存すると、これから確定する予約の案内が変わります。すでに案内を受け取る予約には反映されません。変更はメッセージで知らせてください。公開ページには出ません";
}

/** 集合案内を保存したあとに言うこと。保存の前の1行と同じ区別で、確定済みの予約に届くかを言う。 */
export function guideSavedNotice(firstSave: boolean): string {
  return firstSave
    ? "集合案内を保存しました。開催前で確定済みの予約にも、この案内を使います。"
    : "集合案内を保存しました。すでに案内を受け取る予約には反映されません。変更はメッセージで知らせてください。";
}

const NOT_SEEN: Readonly<Record<Exclude<PublicationStatus, "PUBLISHED">, string>> = {
  DRAFT: "保存すると下書きに保存されます。公開するまで旅行者には見えません",
  STOPPED: "保存すると下書きに保存されます。公開し直すまで旅行者には見えません",
  RESTART_REQUIRED: "保存すると下書きに保存されます。公開し直すまで旅行者には見えません",
  SUSPENDED: "運営停止中です。保存はできますが、公開ページは変わりません",
};
const BLOCKED = "保存すると下書きに残ります。公開中のページは、公開条件がそろうまで変わりません";

/** The words of the line, or an empty string for an item that has no 保存 (申込時の質問・販売プラン・埋め込み). */
export function saveEffectLine(input: SaveEffectInput): string {
  const { item, status, bookingOpen, blocked } = input;
  const live = status === "PUBLISHED";
  const reflects = live && !blocked;
  const general = live ? (blocked ? BLOCKED : "保存すると、公開中のページにすぐ反映されます") : NOT_SEEN[status as Exclude<PublicationStatus, "PUBLISHED">];
  switch (item) {
    case "questions":
    case "sales":
    case "embed":
      return "";
    case "guide":
      return guideSaveEffect(input.guideFirstSave === true);
    case "classification":
      return live ? "保存すると、日本語サイトの一覧にすぐ反映されます" : "保存すると分類を記録します。ページを公開すると、日本語サイトの一覧に出ます";
    case "members":
      return live ? "保存すると、公開中のページのメンバーがすぐ変わります" : "保存すると記録されます。ページを公開すると、体験ページに出ます";
    case "party":
    case "cancellation":
      if (!input.saleTermsSaved) return "人数と取消条件がそろうと保存されます。それまでは、このタブを閉じるまで残ります（閉じると消えます）";
      if (live && bookingOpen) return blocked ? "保存すると記録されます。公開条件がそろうまで、予約の条件は今のままです" : "保存すると、次の予約から新しい条件になります。予約済みの分は変わりません";
      return "保存すると記録されます。予約の受付を始めたときから使われます";
    case "price":
      if (reflects && bookingOpen) return "保存すると、公開ページの料金が変わり、次の予約から新しい料金になります";
      if (reflects) return "保存すると、公開ページの料金がすぐ変わります。予約の条件は受付を始めたときから";
      return general;
    case "photos":
      if (reflects) return input.photosAddedUnpublished ? "追加した写真は保存済みです。保存すると、公開中のページに出ます" : "保存すると、写真の並び・説明・削除が公開中のページに反映されます";
      return live ? general : "保存すると、写真の並び・説明・削除が下書きに保存されます";
    case "address":
      return reflects ? "保存すると、公開ページのアドレスがすぐ変わります" : general;
    default:
      return general;
  }
}
