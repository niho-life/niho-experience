/*
 * 集合案内を日本語と英語の2つで持つ（#887、決定 D）。上の組（日本語）が今までの案内、`en` が任意の英語の組。地図と写真は共通。
 * 旅行者に出すのは、予約の言語の組。英語の組が無ければ、日本語のまま出す（予約ページとメールが、そう言う）。
 * 純粋な関数なので、何を保存し、何を「変更あり」と数えるかを単体で確かめられる。
 */

export type GuideTextKey = "collectionOverview" | "address" | "accessInstructions" | "entranceInstructions" | "weatherPlan";

export interface GuideText {
  collectionOverview: string;
  address: string;
  accessInstructions: string;
  entranceInstructions: string;
  itemsToBring: string[];
  weatherPlan: string;
}

export interface GuideWithEnglish extends GuideText {
  mapUrl: string | null;
  photoAssetId: string | null;
  en?: GuideText;
}

export const blankGuideText = (): GuideText => ({ collectionOverview: "", address: "", accessInstructions: "", entranceInstructions: "", itemsToBring: [], weatherPlan: "" });

/** 英語の組に、何か書いてある（空白だけではない）。 */
export function hasEnglishText(en: GuideText | undefined): boolean {
  return !!en && (
    [en.collectionOverview, en.address, en.accessInstructions, en.entranceInstructions, en.weatherPlan].some((value) => value.trim() !== "")
    || en.itemsToBring.some((item) => item.trim() !== "")
  );
}

/** 英語の組に書いたのに、「集合場所の目印」が空：サーバーは、目印が空の英語の組を受け付けない。 */
export function englishProblem(en: GuideText | undefined): string | null {
  return hasEnglishText(en) && en!.collectionOverview.trim() === "" ? "英語の「集合場所の目印」を入れてください。英語の旅行者に出す案内の見出しになります。" : null;
}

/** 「変更あり」の比較に使う形：英語の組が空なら、持たないものとして扱う（書いて消した、は変更ではない）。 */
export function comparableGuide<T extends GuideWithEnglish>(guide: T): T {
  const { en, ...rest } = guide;
  return (hasEnglishText(en) ? { ...rest, en } : rest) as T;
}

const trimmedItems = (items: readonly string[]) => items.map((item) => item.trim()).filter(Boolean);

/** 保存する形：`en` は、英語の組があれば組、無ければ null。 */
export type GuideForSave<T extends GuideWithEnglish> = Omit<T, "en"> & { en: GuideText | null };

/**
 * 保存する形：持ち物の空行を除き、英語の組が空なら `en: null`（「英語の組は持たない」と言う）。
 * サーバーは、`en` が無い保存（英語の組を知らない古い画面）では、いまの英語の組をそのまま残す。この画面は英語の組を知っているので、
 * 空にしたときは `null` を送って消す。送らないと、消したつもりで残る。
 */
export function guideForSave<T extends GuideWithEnglish>(guide: T): GuideForSave<T> {
  const { en, ...rest } = guide;
  const base = { ...rest, mapUrl: guide.mapUrl?.trim() || null, itemsToBring: trimmedItems(guide.itemsToBring) };
  return { ...base, en: hasEnglishText(en) ? { ...en!, itemsToBring: trimmedItems(en!.itemsToBring) } : null } as GuideForSave<T>;
}

/** 言語ごとの、旅行者への一言（編集の中に出す）。 */
export function guideLanguageNote(locale: "en" | "ja", english: GuideText | undefined): string {
  if (locale === "en") {
    return hasEnglishText(english)
      ? "英語の旅行者には、この英語の案内が出ます。住所は、日本語の住所も並べて出します（タクシー・地図用）。"
      : "英語の旅行者には、日本語のまま出ます。日本語の文字が含まれるときだけ、「These details are shown in the language your host wrote them in.」と添えます。英語で書くと、英語の旅行者にはそれが出ます。";
  }
  return hasEnglishText(english) ? "日本語の旅行者には、この日本語の案内が出ます。" : "英語の旅行者には、この日本語のまま出ます。英語の案内を書くと、英語の旅行者にはそれが出ます。";
}

/** 案内がまだ無いまま、予約を受け付けている体験への一言。受付を始める条件にはしない。 */
export const GUIDE_MISSING_WHILE_OPEN = "まだ入れていません。入れると、確定した人にすぐ見えます。（受付を始める条件ではありません）";
