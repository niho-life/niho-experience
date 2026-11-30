import type { Page } from "@playwright/test";

/**
 * Japanese text on a Japanese screen (<html lang="ja">) that is not set in NIHO Sans (#670): one line per element,
 * "tag 「text」 font-family". Hand-written accents (Caveat) pass when their Japanese falls to "NIHO Hand JA". Parts that
 * show the English site (lang="en": the host's preview, an English article being written), the stamp's SVG and form
 * fields are left out. The category is based on computed font-family and font-weight on every runner.
 */
export async function japaneseTextOutsideNihoSans(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const japanese = /[぀-ヿ㐀-鿿]/;
    const found = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? "";
      const element = node.parentElement;
      if (!element || !japanese.test(text)) continue;
      if (element.closest("script, style, noscript, svg, textarea") || element.matches(":lang(en)")) continue;
      const family = getComputedStyle(element).fontFamily;
      if (/"NIHO Sans"/.test(family) || /^"Caveat Variable", "NIHO Hand JA"/.test(family)) continue;
      found.add(`${element.tagName.toLowerCase()} 「${text.slice(0, 16)}」 ${family}`);
    }
    return [...found];
  });
}

/** W6 for headings, W4 for small card headings, W5 for the experience title. */
export async function japaneseHeadingsOutsideW6(page: Page): Promise<string[]> {
  return page.locator('html[lang="ja"] :is(h1, h2, h3):not(:lang(en))').evaluateAll((headings) =>
    headings.flatMap((heading) => {
      const weight = getComputedStyle(heading).fontWeight;
      const expected = heading.matches("h1.experience-title-ja") ? "650" : heading.matches(".font-semibold") ? "600" : "700";
      return weight === expected ? [] : [`${heading.textContent?.trim()}: ${weight} (expected ${expected})`];
    }),
  );
}

/** Visible Japanese labels and text stay below W6 unless explicitly marked as a heading or strong emphasis. */
export async function japaneseTextOutsideWeightScale(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? "";
      const element = node.parentElement;
      if (!element || !/[぀-ヿ㐀-鿿]/.test(text)) continue;
      if (element.closest('script, style, noscript, svg, .sr-only') || element.matches(':lang(en)') || !element.getClientRects().length) continue;
      const style = getComputedStyle(element);
      if (style.visibility !== "visible") continue;
      const weight = Number(style.fontWeight);
      if (weight > 700 || (weight === 700 && !element.closest("h1, h2, h3, .font-black, .font-strong, .text-display, .text-title, .text-section, .text-heading"))) {
        found.add(`${element.tagName.toLowerCase()} 「${text.slice(0, 16)}」 ${weight}`);
      }
    }
    return [...found];
  });
}
