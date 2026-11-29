import { describe, expect, it } from "vitest";
import { copyEditorItem, isEditorItemChanged, parseEditorItem, reapplyEditorItems, type EditorForm, type EditorMedia } from "./publication-editor-items";
import { publicationTermsForm } from "./publication-terms";

function form(over: Partial<EditorForm<EditorMedia>> = {}): EditorForm<EditorMedia> {
  return {
    slug: "synthetic", title: "Experience", unitAmount: "5000",
    content: { lead: "A short introduction", description: "The description", ja: { title: "体験", lead: "紹介", description: "説明" } },
    terms: publicationTermsForm(null, []), media: [], ...over,
  };
}

describe("experience editor item boundaries", () => {
  it("writes only the opened item even with multiple restored drafts", () => {
    const saved = form();
    const current = form({ title: "Title draft", slug: "slug-draft", content: { ...saved.content, lead: "Lead draft" } });
    const result = copyEditorItem("lead", saved, current);
    expect(result).toMatchObject({ title: "Experience", slug: "synthetic", content: { lead: "Lead draft", ja: saved.content.ja } });
    const live = reapplyEditorItems(current, saved, result, ["lead"]);
    expect(live).toMatchObject({ title: "Title draft", slug: "slug-draft", content: { lead: "Lead draft" } });
  });

  it("leaves the local-only manuscript in the storage format of the saved listing", () => {
    const saved = form({ content: { ...form().content, englishOnly: true, ja: {}, jaDraft: { title: "体験", lead: "紹介" } } });
    const current = form({ content: { ...saved.content, jaDraft: { title: "体験", lead: "書きかけ" } } });
    expect(isEditorItemChanged("title", current, saved)).toBe(false);
    expect(copyEditorItem("lead", saved, current).content).toMatchObject({ englishOnly: true, ja: {}, jaDraft: { lead: "書きかけ" } });
    const japaneseOnly = form({ title: "体験", content: { ...form().content, japaneseOnly: true, enTitleDraft: "Experience" } });
    const translated = form({ title: "別の体験", content: { ...japaneseOnly.content, ja: { title: "別の体験" } } });
    expect(copyEditorItem("title", japaneseOnly, translated)).toMatchObject({ title: "別の体験", content: { enTitleDraft: "Experience", ja: { lead: "紹介" } } });
  });

  it("keeps the price, party and cancellation changes independent", () => {
    const saved = form();
    const current = form({ unitAmount: "2000", terms: { ...saved.terms, childAdultRequired: false, minimumParticipants: "2", cancellationPolicy: "NONE" } });
    expect(copyEditorItem("party", saved, current)).toMatchObject({
      unitAmount: "5000", terms: { childAdultRequired: true, minimumParticipants: "2", cancellationPolicy: "" },
    });
    expect(copyEditorItem("price", saved, current)).toMatchObject({
      unitAmount: "2000", terms: { childAdultRequired: false, minimumParticipants: "", cancellationPolicy: "" },
    });
  });

  it("keeps changes from another editor in the same card that the host did not change", () => {
    const previous = form({ content: { included: ["Water"], notIncluded: ["Transport"], ja: { included: ["水"], notIncluded: ["交通費"] } } });
    const local = form({ content: { ...previous.content, included: ["Tea"] } });
    const latest = form({ content: { ...previous.content, notIncluded: ["Taxi"], ja: { included: ["飲み物"], notIncluded: ["タクシー代"] } } });
    expect(reapplyEditorItems(local, previous, latest).content).toEqual({
      included: ["Tea"], notIncluded: ["Taxi"], ja: { included: ["飲み物"], notIncluded: ["タクシー代"] },
    });
  });

  it("keeps language sync metadata when applying an item-level translation in either direction", () => {
    const japaneseSource = form({ content: { ...form().content, languageSync: { japaneseSourceFingerprint: "old" } } });
    const englishTranslation = form({ content: { ...japaneseSource.content, lead: "Translated lead", languageSync: { englishSourceFingerprint: "japanese-source" } } });
    expect(copyEditorItem("lead", japaneseSource, englishTranslation, japaneseSource).content.languageSync)
      .toEqual({ englishSourceFingerprint: "japanese-source" });

    const englishSource = form({ content: { ...form().content, languageSync: { englishSourceFingerprint: "old" } } });
    const japaneseTranslation = form({ content: { ...englishSource.content, ja: { title: "体験", lead: "翻訳した紹介" }, languageSync: { japaneseSourceFingerprint: "english-source" } } });
    expect(copyEditorItem("lead", englishSource, japaneseTranslation, englishSource).content.languageSync)
      .toEqual({ japaneseSourceFingerprint: "english-source" });
  });

  it("clears only references to a removed photo and retains later uploads on a rebase", () => {
    const photo = (id: string, sourcePosition: number): EditorMedia => ({ id, sourcePosition, altText: id, altTextJa: id, publicCredit: null });
    const removed = photo("removed", 0);
    const kept = photo("kept", 1);
    const newPhoto = photo("new", 2);
    const saved = form({
      content: { timeline: [{ photoIndex: 0 }], ja: { timeline: [{ photoIndex: 1 }] }, meetingPoint: { exteriorPhotoIndex: 0 } },
      media: [removed, kept],
    });
    const edited = { ...saved, media: [kept] };
    const latest = { ...saved, media: [removed, kept, newPhoto] };
    expect(reapplyEditorItems(edited, saved, latest)).toMatchObject({
      media: [kept, newPhoto],
      content: { timeline: [{ photoIndex: null }], ja: { timeline: [{ photoIndex: 1 }] }, meetingPoint: { exteriorPhotoIndex: null } },
    });
  });

  it("ignores unknown editor URLs", () => {
    expect(parseEditorItem("photos")).toBe("photos");
    expect(parseEditorItem("constructor")).toBeNull();
    expect(parseEditorItem("not-an-item")).toBeNull();
  });
});
