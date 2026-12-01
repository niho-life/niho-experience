import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StoreValidationError } from "../src/errors.ts";
import { guideKeepingEnglish, guideTextHasJapanese, meetingGuideForLanguage, validateGuestMeetingGuide } from "../src/guest-meeting-guides.ts";

const guide = {
  collectionOverview: "Blue flag",
  address: "1-2-3 Kamakura",
  accessInstructions: "Walk east.",
  entranceInstructions: "Use the garden gate.",
  mapUrl: null,
  photoAssetId: "00000000-0000-4000-8000-000000000401",
  itemsToBring: ["Water bottle"],
  weatherPlan: "Move indoors.",
};

describe("guest booking guide validation", () => {
  it("preserves newlines in multiline meeting fields and normalizes CRLF", () => {
    assert.deepEqual(validateGuestMeetingGuide({
      ...guide,
      address: "1-2-3 Kamakura\r\nRoom 4",
      accessInstructions: "Leave the station\nTurn left at the postbox",
      entranceInstructions: "Use the garden gate.\r",
      weatherPlan: "Move indoors\nif it rains",
    }), {
      ...guide,
      address: "1-2-3 Kamakura\nRoom 4",
      accessInstructions: "Leave the station\nTurn left at the postbox",
      entranceInstructions: "Use the garden gate.",
      weatherPlan: "Move indoors\nif it rains",
    });
  });

  it("continues to reject non-newline control characters in multiline fields", () => {
    assert.throws(() => validateGuestMeetingGuide({ ...guide, accessInstructions: "Walk\tleft" }), StoreValidationError);
  });
});

const english = {
  collectionOverview: "Blue flag at the station", address: "1-2-3 Kamakura (east exit)", accessInstructions: "Walk east.",
  entranceInstructions: "Use the garden gate.", itemsToBring: ["Water bottle"], weatherPlan: "Move indoors.",
};
const japanese = { ...guide, collectionOverview: "青い旗の前", address: "鎌倉市1-2-3", accessInstructions: "東へ歩きます。", entranceInstructions: "庭の門から。", itemsToBring: ["水筒"], weatherPlan: "雨なら屋内。" };

describe("the guide in two languages (#887)", () => {
  it("reads a guide saved before the English set existed exactly as it was, without an `en` key", () => {
    const old = validateGuestMeetingGuide(guide);
    assert.deepEqual(old, guide);
    assert.equal(Object.hasOwn(old, "en"), false);
    assert.equal(Object.hasOwn(validateGuestMeetingGuide({ ...guide, en: null }), "en"), false);
  });

  it("keeps an English set when there is one, normalised the same way, and refuses a shape it does not know", () => {
    const saved = validateGuestMeetingGuide({ ...guide, en: { ...english, address: "1-2-3 Kamakura\r\n(east exit)" } });
    assert.deepEqual(saved.en, { ...english, address: "1-2-3 Kamakura\n(east exit)" });
    // The address and the rest may be empty in the English set; the overview is what says it is written.
    assert.equal(validateGuestMeetingGuide({ ...guide, en: { ...english, address: "", accessInstructions: "", entranceInstructions: "", weatherPlan: "", itemsToBring: [] } }).en?.address, "");
    assert.throws(() => validateGuestMeetingGuide({ ...guide, en: { ...english, collectionOverview: "  " } }), StoreValidationError);
    assert.throws(() => validateGuestMeetingGuide({ ...guide, en: { ...english, mapUrl: "https://x.example" } }), StoreValidationError);
    assert.throws(() => validateGuestMeetingGuide({ ...guide, en: { collectionOverview: "x" } }), StoreValidationError);
    assert.throws(() => validateGuestMeetingGuide({ ...guide, en: { ...english, accessInstructions: "Walk\tleft" } }), StoreValidationError);
    assert.throws(() => validateGuestMeetingGuide({ ...guide, en: { ...english, itemsToBring: Array.from({ length: 21 }, () => "x") } }), StoreValidationError);
    assert.throws(() => validateGuestMeetingGuide({ ...guide, other: 1 }), StoreValidationError);
  });

  it("gives a Japanese guest the host's own set, and nothing more", () => {
    const both = validateGuestMeetingGuide({ ...japanese, en: english });
    const chosen = meetingGuideForLanguage(both, "JA");
    assert.equal(chosen.text.collectionOverview, "青い旗の前");
    assert.equal(chosen.inHostLanguage, false);
    assert.equal(chosen.addressJa, null);
  });

  it("gives an English guest the English set with the Japanese address beside it", () => {
    const both = validateGuestMeetingGuide({ ...japanese, en: english });
    const chosen = meetingGuideForLanguage(both, "EN");
    assert.deepEqual(chosen.text, english);
    assert.equal(chosen.inHostLanguage, false);
    assert.equal(chosen.addressJa, "鎌倉市1-2-3");
  });

  it("gives an English guest the host's own words, and says so, when there is no English set (or it is empty)", () => {
    const only = validateGuestMeetingGuide(japanese);
    const chosen = meetingGuideForLanguage(only, "EN");
    assert.equal(chosen.text.collectionOverview, "青い旗の前");
    assert.equal(chosen.inHostLanguage, true);
    assert.equal(chosen.addressJa, null);
    // The English guest of a guide with no English set is told it is in the host's language; a Japanese guest never is.
    assert.equal(meetingGuideForLanguage(only, "JA").inHostLanguage, false);
  });

  it("tells an English guest it is the host's language only when the words contain Japanese: English only, Japanese only, mixed", () => {
    const flag = (over: Record<string, unknown>) => meetingGuideForLanguage(validateGuestMeetingGuide({ ...guide, ...over }), "EN").inHostLanguage;
    // A guide written in English before the English set existed: the English guest has nothing to be told.
    assert.equal(flag({}), false);
    // Japanese only.
    assert.equal(flag(japanese), true);
    // Mixed: only the meeting-place name, only the address, only one item, only the rain plan in Japanese.
    assert.equal(flag({ collectionOverview: "青い旗の前" }), true);
    assert.equal(flag({ address: "鎌倉市1-2-3" }), true);
    assert.equal(flag({ itemsToBring: ["Water bottle", "水筒"] }), true);
    assert.equal(flag({ weatherPlan: "雨なら屋内で行います" }), true);
    assert.equal(flag({ entranceInstructions: "ガーデンゲートから" }), true);
    // Full-width punctuation, letters and digits are not Japanese words.
    assert.equal(flag({ address: "１－２－３　Ｋａｍａｋｕｒａ（ＥＡＳＴ）" }), false);
    // Whatever the words, the English guest still gets the host's own set, and a Japanese guest is never told.
    const mixed = validateGuestMeetingGuide({ ...guide, collectionOverview: "青い旗の前" });
    assert.equal(meetingGuideForLanguage(mixed, "EN").text.address, guide.address);
    assert.equal(meetingGuideForLanguage(mixed, "JA").inHostLanguage, false);
    assert.equal(guideTextHasJapanese(validateGuestMeetingGuide(guide)), false);
    assert.equal(guideTextHasJapanese(validateGuestMeetingGuide(japanese)), true);
  });

  it("leaves out the Japanese address when it adds nothing: empty, or the same as the English one", () => {
    const sameAddress = validateGuestMeetingGuide({ ...japanese, en: { ...english, address: "鎌倉市1-2-3" } });
    assert.equal(meetingGuideForLanguage(sameAddress, "EN").addressJa, null);
    const english2 = { ...english, address: "" };
    // Only the English address is empty: the Japanese one still stands beside nothing.
    assert.equal(meetingGuideForLanguage(validateGuestMeetingGuide({ ...japanese, en: english2 }), "EN").addressJa, "鎌倉市1-2-3");
  });

  it("never mixes the sets: the map and the photo are shared, the words are one language", () => {
    const both = validateGuestMeetingGuide({ ...japanese, mapUrl: "https://maps.example/x", en: english });
    for (const language of ["EN", "JA"] as const) {
      const chosen = meetingGuideForLanguage(both, language);
      assert.deepEqual(Object.keys(chosen.text).sort(), ["accessInstructions", "address", "collectionOverview", "entranceInstructions", "itemsToBring", "weatherPlan"]);
    }
    assert.equal(both.mapUrl, "https://maps.example/x");
  });
});

describe("saving an English set (#887, the second step of the rollout)", () => {
  const english = { collectionOverview: "Blue flag", address: "1-2-3 Kamakura", accessInstructions: "", entranceInstructions: "", itemsToBring: [], weatherPlan: "" };

  it("accepts an English set, and keeps it whole; refuses one without a meeting-place name or in a shape it does not know", () => {
    assert.deepEqual(validateGuestMeetingGuide({ ...guide, en: english }).en, english);
    assert.throws(() => validateGuestMeetingGuide({ ...guide, en: { ...english, collectionOverview: "" } }), StoreValidationError);
    assert.throws(() => validateGuestMeetingGuide({ ...guide, en: { ...english, extra: "x" } }), StoreValidationError);
  });

  it("a guide with no English set is the shape it always had: absent or null leaves `en` out", () => {
    assert.equal("en" in validateGuestMeetingGuide(guide), false);
    assert.equal("en" in validateGuestMeetingGuide({ ...guide, en: null }), false);
  });

  describe("what a save does to the stored English set", () => {
    const stored = validateGuestMeetingGuide({ ...japanese, en: english });
    const keep = (input: Record<string, unknown>, current = stored) => guideKeepingEnglish(input, validateGuestMeetingGuide(input), current);

    it("keeps it when the sender does not know it (an older screen sends no `en`): the other language is never wiped", () => {
      const fromOlderScreen = { ...japanese, collectionOverview: "改札の前" };
      assert.deepEqual(keep(fromOlderScreen).en, english);
      assert.equal(keep(fromOlderScreen).collectionOverview, "改札の前");
    });

    it("removes it when the sender says it has none (`en: null`): a screen that knows the English set and shows it empty", () => {
      assert.equal("en" in keep({ ...japanese, en: null }), false);
    });

    it("replaces it when the sender sends one, and sets it when none was stored", () => {
      const next = { ...english, collectionOverview: "Blue flag, east exit" };
      assert.deepEqual(keep({ ...japanese, en: next }).en, next);
      assert.deepEqual(keep({ ...japanese, en: english }, validateGuestMeetingGuide(japanese)).en, english);
    });

    it("has nothing to keep when none is stored, or when nothing could be read", () => {
      assert.equal("en" in keep(japanese, validateGuestMeetingGuide(japanese)), false);
      assert.equal("en" in guideKeepingEnglish(japanese, validateGuestMeetingGuide(japanese), null), false);
    });
  });
});
