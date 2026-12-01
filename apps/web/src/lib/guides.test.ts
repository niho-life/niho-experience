import { describe, expect, it } from "vitest";
import { buildFixtureExperiences, buildPilotExperiences } from "@niho-experience/api-client/mock";
import { kamakuraAfter4Pm } from "@/content/guides/kamakura-after-4-pm";
import { PUBLISHED_GUIDES, SAMPLE_GUIDES, guideRegistry, type Guide } from "@/content/guides";
import { formatGuideDate, guideAlternates, guidePairHref, japaneseGuideAlternates, publicGuideArticleToGuide, guideCtaInsertAfter, guideOutline, guideProblems, guidePublishProblems, guideReadMinutes, guideRegistryProblems, guidesForExperience, guideSummary, isGuideDate, listedExperienceSlugs, relatedGuidesOf, shareableGuideImage, sortGuides } from "./guides";
import { parseGuideMarkdown } from "./guide-markdown";
import { pickRelatedExperiences } from "./related-experiences";
import { guideArticleJsonLd } from "./structured-data";

const SITE = "https://experience.example.com";
const [sample] = SAMPLE_GUIDES as [Guide, ...Guide[]];

describe("registered guides", () => {
  // Every published guide (and the preview's samples) must pass: a bad article fails CI here, not on the page.
  it("published guides are valid on their own, without the samples", () => {
    expect(guideRegistryProblems(PUBLISHED_GUIDES)).toEqual([]);
  });

  it("published guides keep no [CONFIRM: …] and no provisional /sample/ photo", () => {
    expect(PUBLISHED_GUIDES.flatMap((guide) => guidePublishProblems(guide).map((problem) => `${guide.slug}: ${problem}`))).toEqual([]);
  });

  it("keeps the real legacy article valid only as an ops import source", () => {
    expect(PUBLISHED_GUIDES).not.toContain(kamakuraAfter4Pm);
    expect(guideRegistryProblems([kamakuraAfter4Pm])).toEqual([]);
    expect(guidePublishProblems(kamakuraAfter4Pm)).toEqual([]);
  });

  it("the mock preview sample registry is valid", () => {
    expect(guideRegistryProblems(guideRegistry(true))).toEqual([]);
  });

  it("only the mock preview gets the samples", () => {
    expect(PUBLISHED_GUIDES).toEqual([]);
    expect(guideRegistry(false)).toEqual([]);
    expect(guideRegistry(true)).toEqual(SAMPLE_GUIDES);
  });

  it("selects the dinner CTA in both the pilot preview and the current live catalog", () => {
    expect(listedExperienceSlugs(kamakuraAfter4Pm, buildPilotExperiences())).toEqual(["kamakura-community-dinner"]);
    expect(listedExperienceSlugs(kamakuraAfter4Pm, [{ slug: "community-dinner-with-locals" }])).toEqual(["community-dinner-with-locals"]);
  });

  it("samples are marked as samples, point at synthetic experiences, and published guides are not samples", () => {
    const synthetic = new Set(buildFixtureExperiences().map((experience) => experience.slug));
    for (const guide of SAMPLE_GUIDES) {
      expect(guide.slug).toMatch(/^sample-/);
      expect(guide.title).toMatch(/\(sample guide\)$/);
      expect(guide.author.name).toMatch(/\(sample\)$/);
      expect(guide.body).toMatch(/^\*This is a sample guide for previews\./);
      expect(guide.hero?.licensed ?? false).toBe(false);
      for (const slug of guide.relatedExperienceSlugs) expect(synthetic.has(slug), slug).toBe(true);
    }
    for (const guide of PUBLISHED_GUIDES) {
      expect(guide.slug).not.toMatch(/^sample-/);
      expect(`${guide.title} ${guide.author.name} ${guide.body}`).not.toMatch(/\(sample/i);
    }
  });
});

describe("guide validation", () => {
  const problemsOf = (change: Partial<Guide>) => guideProblems({ ...sample, ...change });

  it.each([
    [{ slug: "Bad Slug" }, /slug must be/],
    [{ slug: "double--hyphen" }, /slug must be/],
    [{ title: "" }, /title is empty/],
    [{ title: " Padded" }, /leading or trailing spaces/],
    [{ title: "x".repeat(111) }, /title is longer than 110/],
    [{ description: "x".repeat(161) }, /description is longer than 160/],
    [{ pillar: "culture" as never }, /pillar must be one of/],
    [{ author: { name: "", role: "Editor" } }, /author.name is empty/],
    [{ author: { name: "A", role: "" } }, /author.role is empty/],
    [{ author: { name: "A", role: "Editor", bio: "" } }, /author.bio is empty/],
    [{ publishedAt: "2026-02-30" }, /publishedAt must be/],
    [{ updatedAt: "26-10-24" }, /updatedAt must be/],
    [{ checkedAt: "26-10-24" }, /checkedAt must be/],
    [{ readMinutes: 0 }, /readMinutes must be/],
    [{ publishedAt: "2026-10-25", updatedAt: "2026-10-24" }, /before publishedAt/],
    [{ hero: { src: "javascript:x", alt: "A", width: 10, height: 10, licensed: false } }, /hero.src/],
    [{ hero: { src: "/a.jpg", alt: "", width: 10, height: 10, licensed: false } }, /hero.alt is empty/],
    [{ hero: { src: "/a.jpg", alt: "A", width: 0, height: 10, licensed: false } }, /positive integers/],
    [{ hero: undefined, video: { youtubeId: "abcDEF123_-", caption: "Host" } }, /video requires a hero photo/],
    [{ video: { youtubeId: "bad?autoplay=1", caption: "Host" } }, /video.youtubeId/],
    [{ relatedExperienceSlugs: ["only-one"] }, /needs 2–3 slugs/],
    [{ relatedExperienceSlugs: ["a", "b", "c", "d"] }, /needs 2–3 slugs/],
    [{ relatedExperienceSlugs: ["a", "a"] }, /repeats a slug/],
    [{ relatedGuideSlugs: [sample.slug] }, /points at the guide itself/],
    [{ faq: [{ question: "Q?", answer: "" }] }, /answer is empty/],
    [{ faq: [{ question: "Q?", answer: "A." }, { question: "q?", answer: "B." }] }, /repeats a question/],
    [{ faq: [{ question: "Q?", answer: "An **unclosed answer" }] }, /faq\[0\]\.answer: line 1: Unclosed \*\*/],
    [{ faq: [{ question: "Q?", answer: "See [here](javascript:void)." }] }, /faq\[0\]\.answer: line 1: Unsafe or unsupported link/],
    [{ faq: [{ question: "Q?", answer: "One.\n\nTwo." }] }, /faq\[0\]\.answer: line 2: An answer is one paragraph/],
    [{ body: "![](/a.jpg)" }, /body: line 1: A photo needs alt text/],
    [{ body: "| a | b |\n| 1 | 2 |" }, /body: line 2: Put a separator row/],
    [{ body: ":::note\nUnclosed" }, /body: line 1: ":::note" is never closed/],
    [{ body: "" }, /body is empty/],
    [{ body: "<script>alert(1)</script>" }, /body: line 1: Raw HTML/],
    [{ translations: { ja: { title: "題名", description: "説明", body: "# 見出し", faq: [] } } }, /translations.ja.body: line 1/],
  ])("refuses %j", (change, message) => {
    expect(problemsOf(change as Partial<Guide>).join("\n")).toMatch(message);
  });

  it("accepts formatted FAQ answers, photos, tables, notes and [CONFIRM: …] in a guide", () => {
    expect(problemsOf({
      faq: [{ question: "Is it open?", answer: "**Usually**, see [the page](/experiences) [CONFIRM: hours]." }],
      body: "Intro.\n\n![A gate](/guides/gate.jpg \"The gate\")\n\n| What | When |\n| --- | --- |\n| Open | 9:00 |\n\n:::note\nChecked [CONFIRM: date].\n:::",
    })).toEqual([]);
  });

  it("refuses duplicate slugs and related guides missing from the registry", () => {
    const problems = guideRegistryProblems([sample, sample]).join("\n");
    expect(problems).toMatch(/used twice/);
    expect(guideRegistryProblems([sample]).join("\n")).toMatch(/related guide "sample-rainy-day-in-kamakura" is not in this registry/);
  });

  it("checks real dates", () => {
    expect(isGuideDate("2026-10-24")).toBe(true);
    expect(isGuideDate("2026-13-01")).toBe(false);
    expect(isGuideDate("2026-10-24T00:00:00Z")).toBe(false);
    expect(formatGuideDate("2026-10-24")).toBe("24 Oct 2026");
  });
});

describe("publish blockers", () => {
  const clean: Guide = { ...sample, hero: { ...sample.hero!, src: "/guides/dinner.jpg" } };

  it("pass a guide with nothing to confirm and no provisional photo (the samples' placeholders are not /sample/)", () => {
    expect(guidePublishProblems(clean)).toEqual([]);
    expect(guidePublishProblems(sample)).toEqual([]);
  });

  it("requires a pillar, author bio and a table-of-contents heading before publication", () => {
    expect(guidePublishProblems({ ...clean, pillar: undefined, author: { ...clean.author, bio: undefined }, body: "A paragraph only." })).toEqual([
      "pillar is required before publication",
      "author.bio is required before publication",
      "body needs at least one ## heading for the table of contents",
    ]);
  });

  it("blocks unchecked claims in the author bio and hero caption", () => {
    expect(guidePublishProblems({
      ...clean,
      author: { ...clean.author, bio: "Editor [CONFIRM: title]" },
      hero: { ...clean.hero!, caption: "Photo [CONFIRM: credit]" },
    })).toEqual([
      "author.bio still has a [CONFIRM: …] to check",
      "hero.caption still has a [CONFIRM: …] to check",
    ]);
  });

  it("flag every [CONFIRM: …] in the title, description, body and FAQ, also in the Japanese version", () => {
    const problems = guidePublishProblems({
      ...clean,
      title: "Zazen [CONFIRM: name]",
      description: "Mornings [CONFIRM: days]",
      body: "Open daily [CONFIRM: ask].",
      faq: [{ question: "Open on [CONFIRM: Mondays]?", answer: "Yes [CONFIRM: check]." }],
      translations: { ja: { title: "題名", description: "説明", body: "本文 [CONFIRM: 確認]", faq: [{ question: "質問", answer: "\\[CONFIRM: escaped still counts]" }] } },
    });
    expect(problems).toEqual([
      "title still has a [CONFIRM: …] to check",
      "description still has a [CONFIRM: …] to check",
      "body still has a [CONFIRM: …] to check",
      "faq[0].question still has a [CONFIRM: …] to check",
      "faq[0].answer still has a [CONFIRM: …] to check",
      "body needs at least one ## heading for the table of contents",
      "translations.ja.body still has a [CONFIRM: …] to check",
      "translations.ja.faq[0].answer still has a [CONFIRM: …] to check",
    ]);
  });

  it("flag provisional /sample/ photos as the hero or in the body", () => {
    expect(guidePublishProblems({
      ...clean,
      hero: { ...clean.hero!, src: "/sample/photos/zazen-hall.jpg" },
      body: "![A hall](/sample/photos/hall.jpg)\n\n![A gate](/guides/gate.jpg)\n\n![Remote](https://cdn.example.com/sample/a.jpg)",
    })).toEqual([
      "body uses the provisional photo /sample/photos/hall.jpg",
      "body uses the provisional photo https://cdn.example.com/sample/a.jpg",
      "body needs at least one ## heading for the table of contents",
      "hero uses the provisional photo /sample/photos/zazen-hall.jpg",
    ]);
  });
});

describe("guide selection", () => {
  it("sorts by the newest update, then the title", () => {
    expect(sortGuides(SAMPLE_GUIDES).map((guide) => guide.updatedAt)).toEqual(["2026-10-24", "2026-10-22", "2026-10-18"]);
  });

  it("derives reading time and unique heading ids, including duplicate headings", () => {
    expect(guideReadMinutes({ ...sample, readMinutes: 9 })).toBe(9);
    expect(guideReadMinutes({ ...sample, readMinutes: undefined, title: "Short", description: "Short", body: "## One\n\nA few words.", faq: [] })).toBe(1);
    const blocks = parseGuideMarkdown("## Same heading\n\nText.\n\n### Same heading\n\n## Same heading\n\nMore.");
    const outline = guideOutline(blocks);
    expect(outline.map(({ id, sectionNumber }) => [id, sectionNumber])).toEqual([["same-heading", 1], ["same-heading-2", undefined], ["same-heading-3", 2]]);
    expect(guideCtaInsertAfter(blocks, outline)).toBe(2);
  });

  it("finds the guides about an experience, and none for an experience no guide mentions", () => {
    expect(guidesForExperience(SAMPLE_GUIDES, "evening-pottery-session").map((guide) => guide.slug)).toEqual(["sample-first-evening-in-kamakura", "sample-rainy-day-in-kamakura"]);
    expect(guidesForExperience(SAMPLE_GUIDES, "home-cooked-dinner-with-locals").map((guide) => guide.slug)).toEqual(["sample-first-evening-in-kamakura", "sample-kamakura-day-plan"]);
    expect(guidesForExperience(SAMPLE_GUIDES, "seaside-cycling-and-market-breakfast").map((guide) => guide.slug)).toEqual(["sample-kamakura-day-plan"]);
    expect(guidesForExperience(PUBLISHED_GUIDES, "home-cooked-dinner-with-locals")).toEqual([]);
  });

  it("keeps related guides that exist and listed experiences, in the guide's order", () => {
    expect(relatedGuidesOf(SAMPLE_GUIDES, sample).map((guide) => guide.slug)).toEqual(["sample-rainy-day-in-kamakura", "sample-kamakura-day-plan"]);
    expect(relatedGuidesOf([sample], sample)).toEqual([]);
    expect(listedExperienceSlugs(sample, [{ slug: "evening-pottery-session" }, { slug: "home-cooked-dinner-with-locals" }])).toEqual(["home-cooked-dinner-with-locals", "evening-pottery-session"]);
    expect(listedExperienceSlugs(sample, [{ slug: "kamakura-calligraphy" }])).toEqual([]);
  });

  it("gives hreflang en and x-default, and ja only with a translation and a Japanese route", () => {
    const canonical = `${SITE}/guides/${sample.slug}`;
    expect(guideAlternates(sample, canonical, null)).toEqual({ canonical, languages: { en: canonical, "x-default": canonical } });
    expect(guideAlternates(sample, canonical, `${SITE}/ja/guides/${sample.slug}`)).toEqual({ canonical, languages: { en: canonical, "x-default": canonical } });
    const translated = { ...sample, translations: { ja: { title: "題名", description: "説明", body: "本文。", faq: [] } } };
    expect(guideProblems(translated)).toEqual([]);
    expect(guideAlternates(translated, canonical, null).languages).not.toHaveProperty("ja");
    expect(guideAlternates(translated, canonical, `${SITE}/ja/guides/${sample.slug}`).languages).toEqual({ en: canonical, ja: `${SITE}/ja/guides/${sample.slug}`, "x-default": canonical });
  });
});

describe("hreflang of a pair of articles (#928)", () => {
  const canonical = `${SITE}/guides/${sample.slug}`;
  const paired = { ...sample, pair: { slug: "rainy-kamakura-ja", language: "ja" as const } };
  const japanese = { ...sample, slug: "rainy-kamakura-ja", language: "ja" as const, pair: { slug: sample.slug, language: "en" as const } };

  it("says ja on the English article, and en with x-default on the Japanese one, only while the pair is there", () => {
    expect(guideAlternates(paired, canonical, `${SITE}/ja/guides/rainy-kamakura-ja`)).toEqual({ canonical, languages: { en: canonical, ja: `${SITE}/ja/guides/rainy-kamakura-ja`, "x-default": canonical } });
    // No pair (unpaired, unlisted, stopped or not public: the store leaves `pair` out): as before.
    expect(guideAlternates(sample, canonical, null)).toEqual({ canonical, languages: { en: canonical, "x-default": canonical } });
    const jaCanonical = `${SITE}/ja/guides/rainy-kamakura-ja`;
    expect(japaneseGuideAlternates(japanese, jaCanonical, SITE)).toEqual({ canonical: jaCanonical, languages: { ja: jaCanonical, en: canonical, "x-default": canonical } });
    expect(japaneseGuideAlternates({ ...japanese, pair: undefined }, jaCanonical, SITE)).toEqual({ canonical: jaCanonical });
  });

  it("leads from one article to the other, and nowhere for an article with no pair", () => {
    expect(guidePairHref(paired)).toBe("/ja/guides/rainy-kamakura-ja");
    expect(guidePairHref(japanese)).toBe(`/guides/${sample.slug}`);
    expect(guidePairHref(sample)).toBeNull();
  });

  it("carries the pair from the store's public article to the page's guide", () => {
    const article = { articleId: "a", publicationId: 1, publicationNumber: 1, sourceRevision: 1, slug: "x", subject: { kind: "WRITER" }, category: { slug: "walks", labelEn: "Walks", labelJa: "歩く", displayOrder: 1 },
      title: "T", description: "D", content: { markdown: "## H\n\nB", language: "en", author: sample.author }, visibility: "PUBLIC", indexable: true, productLinks: [], figures: [],
      firstPublishedAtUtc: "2026-12-01T00:00:00.000Z", publishedAtUtc: "2026-12-01T00:00:00.000Z" } as never;
    expect(publicGuideArticleToGuide({ ...(article as object), pair: { slug: "x-ja", language: "ja" } } as never).pair).toEqual({ slug: "x-ja", language: "ja" });
    expect(publicGuideArticleToGuide(article)).not.toHaveProperty("pair");
  });
});

describe("Article structured data", () => {
  it("says only what the page shows, with the site's publisher and no unlicensed image", () => {
    const data = guideArticleJsonLd(sample, SITE, "NIHO Travel");
    const url = `${SITE}/guides/${sample.slug}`;
    expect(data).toEqual({
      "@context": "https://schema.org",
      "@type": "Article",
      headline: sample.title,
      description: sample.description,
      url,
      mainEntityOfPage: { "@type": "WebPage", "@id": url },
      inLanguage: "en",
      articleSection: "Evenings",
      author: { "@type": "Person", name: sample.author.name, jobTitle: sample.author.role, description: sample.author.bio },
      datePublished: sample.publishedAt,
      dateModified: sample.updatedAt,
      publisher: { "@type": "Organization", "@id": `${SITE}/#organization`, name: "NIHO Travel", url: `${SITE}/` },
    });
    expect(shareableGuideImage(sample, SITE)).toBeNull();
  });

  it("adds the hero only when it is licensed for sharing", () => {
    const licensed = { ...sample, hero: { ...sample.hero!, licensed: true } };
    expect(guideArticleJsonLd(licensed, SITE, "NIHO Travel").image).toEqual([`${SITE}/placeholders/dinner.svg`]);
    const external = { ...sample, hero: { ...sample.hero!, src: "https://images.example.com/a.jpg", licensed: true } };
    expect(guideArticleJsonLd(external, SITE, "NIHO Travel").image).toEqual(["https://images.example.com/a.jpg"]);
    const none = { ...sample, hero: undefined };
    expect(guideArticleJsonLd(none, SITE, "NIHO Travel")).not.toHaveProperty("image");
  });
});

describe("guide summary (meta description fallback)", () => {
  const leadless = (body: string): Guide => ({ ...sample, description: "", body });

  it("is the description whenever the guide has one", () => {
    expect(guideSummary(sample)).toBe(sample.description);
    expect(guideSummary({ ...sample, body: "## A\n\nSomething else entirely." })).toBe(sample.description);
  });

  it("reads the opening paragraphs as plain text, skipping headings, photos, lists and notes", () => {
    const body = [
      "## Getting there",
      "",
      "Meet at the **station** and follow [the coast](https://maps.example.com/coast).",
      "",
      "![A lane](https://images.example.com/a.jpg)",
      "",
      "- Bring water",
      "",
      ":::note",
      "A note.",
      ":::",
      "",
      "Then   sit down for tea.",
    ].join("\n");
    expect(guideSummary(leadless(body))).toBe("Meet at the station and follow the coast. Then sit down for tea.");
    expect(guideSummary(leadless("## Only a heading"))).toBe("");
  });

  it("cuts over 160 characters at the last sentence end", () => {
    // Guides are English only, so the experience pages' rule applies as it is.
    const summary = guideSummary(leadless(`${"A".repeat(90)}. ${"B".repeat(90)}.`));
    expect(summary).toBe(`${"A".repeat(90)}.`);
  });

  it("falls back to a word boundary with an ellipsis when no sentence ends in time", () => {
    const summary = guideSummary(leadless(`Kamakura ${"evening ".repeat(40)}`));
    expect(summary.length).toBeLessThanOrEqual(160);
    expect(summary).toMatch(/ evening…$/);
  });
});

describe("related guides by CMS category", () => {
  const categorizedGuide = (slug: string, updatedAt: string, extra: Partial<Guide> = {}): Guide => ({
    ...sample,
    slug,
    title: `Synthetic ${slug}`,
    pillar: undefined,
    category: { slug: "walks", label: "Walks", displayOrder: 1 },
    relatedGuideSlugs: [],
    updatedAt,
    ...extra,
  });

  it("uses only explicit related-guide links, in editorial order and at most three", () => {
    const self = categorizedGuide("self", "2026-10-10", { relatedGuideSlugs: ["middle", "newest", "third", "older"] });
    const guides = [
      self,
      categorizedGuide("older", "2026-10-01"),
      categorizedGuide("newest", "2026-10-30"),
      categorizedGuide("middle", "2026-10-20"),
      categorizedGuide("third", "2026-10-05"),
      categorizedGuide("hidden", "2026-10-31", { unlisted: true }),
      categorizedGuide("other", "2026-10-29", { category: { slug: "food", label: "Food", displayOrder: 2 } }),
    ];
    expect(relatedGuidesOf(guides, self).map((guide) => guide.slug)).toEqual(["middle", "newest", "third"]);
    expect(relatedGuidesOf([self], self)).toEqual([]);
    expect(relatedGuidesOf(guides, { ...self, category: undefined }).map((guide) => guide.slug)).toEqual(["middle", "newest", "third"]);
  });

  it("leaves static and database guides as they were (their own related guides only)", () => {
    expect(relatedGuidesOf(SAMPLE_GUIDES, sample).map((guide) => guide.slug)).toEqual(["sample-rainy-day-in-kamakura", "sample-kamakura-day-plan"]);
    const categorized = { ...sample, relatedGuideSlugs: [], category: { slug: "walks", label: "Walks", displayOrder: 1 } };
    expect(relatedGuidesOf([categorized, categorizedGuide("same-category", "2026-10-30")], categorized)).toEqual([]);
  });
});

describe("Article structured data for what the page shows", () => {
  it("uses the category as the section before the pillar, and leaves it out with neither", () => {
    const categorized = { ...sample, category: { slug: "walks", label: "Coastal walks", displayOrder: 1 } };
    expect(guideArticleJsonLd(categorized, SITE, "NIHO Travel").articleSection).toBe("Coastal walks");
    expect(guideArticleJsonLd({ ...sample, pillar: undefined }, SITE, "NIHO Travel")).not.toHaveProperty("articleSection");
  });

  it("describes a lead-less guide by its summary, and the author by the role and introduction the page shows", () => {
    const leadless = { ...sample, description: "", body: "## A\n\nThe opening paragraph.", author: { name: "Sample Writer", bio: "Writes about the sea." } };
    const data = guideArticleJsonLd(leadless, SITE, "NIHO Travel");
    expect(data.description).toBe("The opening paragraph.");
    expect(data.author).toEqual({ "@type": "Person", name: "Sample Writer", description: "Writes about the sea." });
    expect(guideArticleJsonLd({ ...leadless, body: "## Only a heading" }, SITE, "NIHO Travel")).not.toHaveProperty("description");
  });

  it("mentions the experiences shown as booking cards, and none when none are shown", () => {
    const data = guideArticleJsonLd(sample, SITE, "NIHO Travel", [{ slug: "evening-pottery-session", name: "Evening pottery session" }]);
    expect(data.mentions).toEqual([{ "@type": "TouristTrip", name: "Evening pottery session", url: `${SITE}/experiences/evening-pottery-session` }]);
    expect(guideArticleJsonLd(sample, SITE, "NIHO Travel", [])).not.toHaveProperty("mentions");
  });
});

describe("related experiences on a detail page", () => {
  const listed = [
    { slug: "dinner", themes: ["FOOD", "LOCAL_LIFE"] },
    { slug: "indigo", themes: ["CRAFT", "CULTURE"] },
    { slug: "cycling", themes: ["OUTDOORS", "FOOD"] },
    { slug: "pottery", themes: ["CRAFT", "CULTURE"] },
    { slug: "coffee", themes: ["FOOD", "CRAFT"] },
  ];

  it("never includes the current one, prefers shared themes and keeps the catalogue order for ties", () => {
    expect(pickRelatedExperiences("indigo", listed).map((item) => item.slug)).toEqual(["pottery", "coffee", "dinner"]);
    expect(pickRelatedExperiences("dinner", listed).map((item) => item.slug)).toEqual(["cycling", "coffee", "indigo"]);
    expect(pickRelatedExperiences("dinner", listed, 2)).toHaveLength(2);
  });

  it("falls back to the catalogue order without themes, and gives none when nothing else is listed", () => {
    expect(pickRelatedExperiences("b", [{ slug: "a" }, { slug: "b" }, { slug: "c" }]).map((item) => item.slug)).toEqual(["a", "c"]);
    expect(pickRelatedExperiences("a", [{ slug: "a" }])).toEqual([]);
    expect(pickRelatedExperiences("missing", [{ slug: "a" }]).map((item) => item.slug)).toEqual(["a"]);
  });
});
