import { canonicalPublicationJson } from "./publication-confirmation";
import { publicationEnglishTitle, publicationListing, withPublicationListing } from "./publication-language";
import type { PublicationTermsForm } from "./publication-terms";

export const EDITOR_SECTIONS = [
  ["page", "体験ページ"],
  ["pricing", "料金と予約"],
  ["schedule", "開催日"],
  ["settings", "掲載"],
] as const;
export type EditorSection = (typeof EDITOR_SECTIONS)[number][0];

export const EDITOR_ITEMS = {
  photos: { label: "写真", section: "page" },
  title: { label: "体験名", section: "page" },
  lead: { label: "ひとこと紹介", section: "page" },
  description: { label: "詳しい説明", section: "page" },
  highlights: { label: "見どころ", section: "page" },
  timeline: { label: "当日の流れ", section: "page" },
  included: { label: "含まれるもの", section: "page" },
  meeting: { label: "集合場所", section: "page" },
  guide: { label: "予約後に送る集合案内", section: "page" },
  language: { label: "当日の言語", section: "page" },
  notes: { label: "参加前の注意", section: "page" },
  faq: { label: "よくある質問", section: "page" },
  members: { label: "体験に出すメンバー", section: "page" },
  price: { label: "料金", section: "pricing" },
  party: { label: "人数", section: "pricing" },
  cancellation: { label: "取消条件", section: "pricing" },
  questions: { label: "申込時の質問", section: "pricing" },
  sales: { label: "販売プラン", section: "pricing" },
  listing: { label: "掲載する言語", section: "settings" },
  address: { label: "ページのアドレス", section: "settings" },
  classification: { label: "日本語の一覧での分類", section: "settings" },
  embed: { label: "自分のサイトに貼る", section: "settings" },
} as const satisfies Record<string, { label: string; section: EditorSection }>;

export type EditorItem = keyof typeof EDITOR_ITEMS;
export const editorItems = Object.keys(EDITOR_ITEMS) as EditorItem[];
export function parseEditorItem(value: string | null): EditorItem | null {
  return value && Object.hasOwn(EDITOR_ITEMS, value) ? value as EditorItem : null;
}

export const MANUSCRIPT_FIELDS = {
  title: ["title"],
  lead: ["lead"],
  description: ["description"],
  highlights: ["highlights"],
  timeline: ["timeline"],
  included: ["included", "notIncluded"],
  language: ["language"],
  notes: ["knowBeforeYouGo", "notSuitableFor"],
  faq: ["faq"],
} as const;
export type ManuscriptItem = keyof typeof MANUSCRIPT_FIELDS;
export function isManuscriptItem(item: EditorItem | null): item is ManuscriptItem {
  return item !== null && Object.hasOwn(MANUSCRIPT_FIELDS, item);
}

const TERM_FIELDS = {
  price: ["offerPrices", "childPricingEnabled", "childPriceYen", "childMinAge", "childMaxAge", "childAdultRequired"],
  party: ["minimumParticipants", "minimumChargeableParticipants", "maxPartySize", "minimumAttendance"],
  cancellation: ["cancellationPolicy", "cancellationWindowValue", "cancellationWindowUnit", "cancellationRefundPercent"],
} as const satisfies Record<string, readonly (keyof PublicationTermsForm)[]>;
export type TermsItem = keyof typeof TERM_FIELDS;
export function isTermsItem(item: EditorItem | null): item is TermsItem {
  return item !== null && Object.hasOwn(TERM_FIELDS, item);
}

export type EditorMedia = {
  id: string;
  sourcePosition: number;
  altText: string;
  altTextJa: string;
  publicCredit: string | null;
};

export type EditorForm<M extends EditorMedia> = {
  slug: string;
  title: string;
  unitAmount: string;
  content: Record<string, unknown>;
  terms: PublicationTermsForm;
  media: M[];
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function setKey(result: Record<string, unknown>, key: string, value: unknown) {
  if (value === undefined) delete result[key];
  else result[key] = value;
}

function japaneseKey(content: Record<string, unknown>) {
  return content.englishOnly === true ? "jaDraft" : "ja";
}

const MEETING_FIELDS = ["meetingPointDisclosure", "meetingOverview", "publicMapPoint", "publicMapArea", "meetingPoint"] as const;

export function editorMediaValues(media: readonly EditorMedia[]) {
  return media.map(({ id, altText, altTextJa, publicCredit }) => ({ id, altText, altTextJa, publicCredit }));
}

function titleInJapanese(form: EditorForm<EditorMedia>) {
  return record(form.content[japaneseKey(form.content)]).title ?? "";
}

function manuscriptValue(key: string, value: unknown) {
  if (key === "title" || key === "lead" || key === "description" || key === "language") return typeof value === "string" ? value : "";
  return Array.isArray(value) ? value : [];
}
function changed(before: unknown, after: unknown) {
  return canonicalPublicationJson(before) !== canonicalPublicationJson(after);
}
function editorItemValue(item: EditorItem, form: EditorForm<EditorMedia>): unknown {
  const { content } = form;
  if (item === "title") return [publicationEnglishTitle(content, form.title), titleInJapanese(form)];
  if (item === "language") return [record(content.facts).language ?? "", record(content[japaneseKey(content)]).language ?? ""];
  if (isManuscriptItem(item)) {
    const ja = record(content[japaneseKey(content)]);
    return MANUSCRIPT_FIELDS[item].map((key) => [manuscriptValue(key, content[key]), manuscriptValue(key, ja[key])]);
  }
  if (item === "photos") return editorMediaValues(form.media);
  if (item === "address") return form.slug;
  if (item === "listing") return publicationListing(content);
  if (item === "meeting") return MEETING_FIELDS.map((key) => content[key]);
  if (isTermsItem(item)) return [item === "price" ? form.unitAmount : null, ...TERM_FIELDS[item].map((key) => form.terms[key])];
  return null;
}

export function isEditorItemChanged(item: EditorItem, current: EditorForm<EditorMedia>, saved: EditorForm<EditorMedia>) {
  return changed(editorItemValue(item, saved), editorItemValue(item, current));
}

/** Takes the selected item from an editor draft and keeps all other server values, including the other language's storage format. */
export function copyEditorItem<M extends EditorMedia>(item: EditorItem, base: EditorForm<M>, source: EditorForm<M>, previous?: EditorForm<M>): EditorForm<M> {
  if (item === "listing") return { ...base, ...withPublicationListing(base, publicationListing(source.content)) };
  if (item === "address") return { ...base, slug: source.slug };
  if (isTermsItem(item)) {
    const keys = TERM_FIELDS[item].filter((key) => !previous || changed(previous.terms[key], source.terms[key]));
    const values = Object.fromEntries(keys.map((key) => [key, source.terms[key]]));
    return { ...base, unitAmount: item === "price" && (!previous || previous.unitAmount !== source.unitAmount) ? source.unitAmount : base.unitAmount, terms: { ...base.terms, ...values } };
  }
  if (item === "photos") {
    const media = previous ? reapplyPhotos(base.media, previous.media, source.media) : source.media;
    const remaining = new Set(media.map((photo) => photo.id));
    const removed = new Set(base.media.filter((photo) => !remaining.has(photo.id)).map((photo) => photo.sourcePosition));
    if (!removed.size) return { ...base, media };
    const content = withoutPhotoReferences(base.content, removed);
    return { ...base, content, media };
  }
  if (item === "meeting") {
    const content = { ...base.content };
    for (const key of MEETING_FIELDS) if (!previous || changed(previous.content[key], source.content[key])) setKey(content, key, source.content[key]);
    return { ...base, content };
  }
  if (!isManuscriptItem(item)) return base;
  const content = { ...base.content };
  const key = japaneseKey(content);
  const ja = { ...record(content[key]) };
  const sourceJa = record(source.content[japaneseKey(source.content)]);
  const previousJa = previous ? record(previous.content[japaneseKey(previous.content)]) : null;
  let title = base.title;
  let touchedJa = false;
  for (const field of MANUSCRIPT_FIELDS[item]) {
    const next = sourceJa[field];
    const seen = manuscriptValue(field, next);
    const previousValue = manuscriptValue(field, previousJa?.[field]);
    if ((!previous || changed(previousValue, seen)) && changed(manuscriptValue(field, ja[field]), seen)) {
      setKey(ja, field, next);
      touchedJa = true;
    }
    if (field === "title") {
      const english = publicationEnglishTitle(source.content, source.title);
      const keepEnglish = previous && publicationEnglishTitle(previous.content, previous.title) === english;
      if (content.japaneseOnly === true) {
        if (!keepEnglish) content.enTitleDraft = english;
        if (touchedJa && typeof next === "string") title = next;
      } else if (!keepEnglish) title = english;
    } else if (field === "language") {
      const english = record(source.content.facts).language;
      if (!previous || changed(record(previous.content.facts).language, english)) {
        const facts = { ...record(content.facts) };
        setKey(facts, "language", english);
        content.facts = facts;
      }
    } else if (!previous || changed(manuscriptValue(field, previous.content[field]), manuscriptValue(field, source.content[field]))) {
      setKey(content, field, source.content[field]);
    }
  }
  if (touchedJa) content[key] = ja;
  if (previous && changed(previous.content.languageSync, source.content.languageSync)) {
    setKey(content, "languageSync", source.content.languageSync);
  }
  return { ...base, title, content };
}

export function withoutPhotoReferences(source: Record<string, unknown>, removed: ReadonlySet<number>): Record<string, unknown> {
  const clearTimeline = (rows: unknown) => Array.isArray(rows) ? rows.map((row: unknown) => {
    const value = record(row);
    return typeof value.photoIndex === "number" && removed.has(value.photoIndex) ? { ...value, photoIndex: null } : row;
  }) : rows;
  const content = { ...source };
  setKey(content, "timeline", clearTimeline(content.timeline));
  const ja = japaneseKey(content);
  if (content[ja]) {
    const manuscript = { ...record(content[ja]) };
    setKey(manuscript, "timeline", clearTimeline(manuscript.timeline));
    content[ja] = manuscript;
  }
  const meeting = record(content.meetingPoint);
  if (typeof meeting.exteriorPhotoIndex === "number" && removed.has(meeting.exteriorPhotoIndex)) {
    content.meetingPoint = { ...meeting, exteriorPhotoIndex: null };
  }
  return content;
}

function reapplyPhotos<M extends EditorMedia>(latest: M[], previous: M[], draft: M[]): M[] {
  const remaining = new Set(draft.map((row) => row.id));
  const oldById = new Map(previous.map((row) => [row.id, row]));
  const edits = new Map(draft.map((row) => [row.id, row]));
  const latestRows = latest.filter((row) => !oldById.has(row.id) || remaining.has(row.id)).map((row) => {
    const old = oldById.get(row.id);
    const edit = edits.get(row.id);
    if (!old || !edit) return row;
    return {
      ...row, altText: old.altText !== edit.altText ? edit.altText : row.altText,
      altTextJa: old.altTextJa !== edit.altTextJa ? edit.altTextJa : row.altTextJa,
      publicCredit: old.publicCredit !== edit.publicCredit ? edit.publicCredit : row.publicCredit,
    };
  });
  const originalOrder = previous.filter((row) => remaining.has(row.id)).map((row) => row.id);
  const editedOrder = draft.filter((row) => oldById.has(row.id)).map((row) => row.id);
  if (!changed(originalOrder, editedOrder)) return latestRows;
  const byId = new Map(latestRows.map((row) => [row.id, row]));
  const reordered = editedOrder.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []);
  let cursor = 0;
  return latestRows.map((row) => oldById.has(row.id) ? reordered[cursor++]! : row);
}

/** After a write or version conflict, reapply only the input which still differs from the prior saved version. */
export function reapplyEditorItems<M extends EditorMedia>(
  current: EditorForm<M>,
  previous: EditorForm<M>,
  latest: EditorForm<M>,
  savedItems: readonly EditorItem[] = [],
): EditorForm<M> {
  return editorItems.reduce((form, item) => (
    !savedItems.includes(item) && isEditorItemChanged(item, current, previous) ? copyEditorItem(item, form, current, previous) : form
  ), latest);
}
