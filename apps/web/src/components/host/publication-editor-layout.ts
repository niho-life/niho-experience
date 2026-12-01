import { EDITOR_ITEMS, editorItems, type EditorItem } from "./publication-editor-items";

/*
 * 体験の編集の並べ方（#841）。2つの区分（体験ページ／予約と掲載）の中に、見出しつきの4つのまとまりを置く。
 * 22の項目（`EDITOR_ITEMS`）はすべて1回ずつ並ぶ。「開催日」は項目ではなく、カレンダーへ行く行だけ。
 * 並べ方だけをここに持ち、画面は何も決めない（保存・権限・公開条件は今までのまま）。
 */

export const EDITOR_TABS = [
  ["page", "体験ページ"],
  ["booking", "予約と掲載"],
] as const;
export type EditorTab = (typeof EDITOR_TABS)[number][0];

export type EditorGroupId = "intro" | "day" | "reservation" | "listing";
/** `schedule` is 開催日: a row that goes to the calendar, not one of the 22 items. */
export type EditorEntry = EditorItem | "schedule";

export const EDITOR_GROUPS: readonly { readonly id: EditorGroupId; readonly tab: EditorTab; readonly label: string; readonly entries: readonly EditorEntry[] }[] = [
  { id: "intro", tab: "page", label: "紹介", entries: ["photos", "title", "lead", "description", "highlights", "members"] },
  { id: "day", tab: "page", label: "当日", entries: ["timeline", "included", "meeting", "guide", "language", "notes", "faq"] },
  { id: "reservation", tab: "booking", label: "料金と予約", entries: ["price", "party", "schedule", "cancellation", "questions", "sales"] },
  { id: "listing", tab: "booking", label: "掲載", entries: ["listing", "address", "classification", "embed"] },
];

/** The tab a group (and so each of its items) belongs to. */
export function editorItemTab(item: EditorItem): EditorTab {
  const group = EDITOR_GROUPS.find((entry) => entry.entries.includes(item));
  return group ? group.tab : "page";
}

/** The item a tab opens on when nothing asks for another: 写真 for the page, 料金 for the booking side. */
export const TAB_FIRST_ITEM: Readonly<Record<EditorTab, EditorItem>> = { page: "photos", booking: "price" };

/** The items in the order the screen lists them, optionally of one tab only. */
export function listedEditorItems(tab?: EditorTab): EditorItem[] {
  return EDITOR_GROUPS.filter((group) => !tab || group.tab === tab)
    .flatMap((group) => group.entries.filter((entry): entry is EditorItem => entry !== "schedule"));
}

/**
 * The item shown on a wide screen when none is chosen (#841): the first item the page needs and has not got yet, in the order
 * of the list; when nothing is missing, the first of the tab (写真). `available` leaves out items the screen does not show
 * (a language the page does not list, a flag that is off).
 */
export function defaultEditorItem(input: { readonly requiredEmpty: readonly EditorItem[]; readonly available: readonly EditorItem[]; readonly tab?: EditorTab }): EditorItem {
  const shown = new Set(input.available);
  const missing = new Set(input.requiredEmpty);
  const pick = listedEditorItems(input.tab).find((item) => missing.has(item) && shown.has(item));
  if (pick) return pick;
  const first = TAB_FIRST_ITEM[input.tab ?? "page"];
  if (shown.has(first)) return first;
  return listedEditorItems(input.tab).find((item) => shown.has(item)) ?? first;
}

/** Every one of the 22 items appears once (used by the tests; a new item must be given a place). */
export function placedEditorItems(): EditorItem[] {
  return EDITOR_GROUPS.flatMap((group) => group.entries.filter((entry): entry is EditorItem => entry !== "schedule"));
}

export function unplacedEditorItems(): EditorItem[] {
  const placed = new Set(placedEditorItems());
  return editorItems.filter((item) => !placed.has(item) || !EDITOR_ITEMS[item]);
}
