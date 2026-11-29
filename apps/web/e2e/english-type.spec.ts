import { expect, test } from "@playwright/test";

// 日本語の画面を NIHO Sans にしても (#670)、英語のサイトの書体は変えない（見出し Fraunces・本文 Nunito）。
test("the English site keeps Fraunces headings and Nunito text, and never uses NIHO Sans", async ({ page }) => {
  for (const path of ["/", "/experiences", "/experiences/home-cooked-dinner-with-locals"]) {
    await page.goto(path);
    const heading = page.getByRole("heading", { level: 1 }).first();
    await expect(heading).toBeVisible();
    expect(await heading.evaluate((element) => getComputedStyle(element).fontFamily), path).toMatch(/^"Fraunces Variable"/);
    expect(await heading.evaluate((element) => getComputedStyle(element).fontWeight), path).toBe("400");
    expect(await page.locator("body").evaluate((element) => getComputedStyle(element).fontFamily), path).toMatch(/^"Nunito Variable", "Hiragino Sans"/);
    const families = await page.evaluate(() => [...new Set([...document.querySelectorAll("body *")].map((element) => getComputedStyle(element).fontFamily))]);
    expect(families.filter((family) => family.includes("NIHO")), path).toEqual([]);
    if (path === "/experiences/home-cooked-dinner-with-locals") {
      const sectionHeading = page.getByRole("heading", { level: 2, name: /What you.?ll do/ });
      await expect(sectionHeading).toHaveCSS("font-family", /Fraunces Variable/);
      await expect(sectionHeading).toHaveCSS("font-weight", "400");
      for (const label of ["Included", "Not included"]) {
        const subheading = page.getByRole("heading", { level: 3, name: label, exact: true });
        await expect(subheading).toBeVisible();
        await expect(subheading).toHaveCSS("font-family", /Nunito Variable/);
        await expect(subheading).toHaveCSS("font-weight", "800");
      }
      const cancellationHeading = page.getByRole("heading", { level: 2, name: "Cancellation", exact: true });
      await expect(cancellationHeading).toHaveCSS("font-family", /Fraunces Variable/);
      await expect(cancellationHeading).toHaveCSS("font-weight", "400");

      const displayWeights = await page.locator("body *").evaluateAll((elements) => [...new Set(elements
        .filter((element) => getComputedStyle(element).fontFamily.startsWith('"Fraunces Variable"'))
        .map((element) => getComputedStyle(element).fontWeight))]);
      expect(displayWeights.every((weight) => weight === "300" || weight === "400")).toBe(true);
    }
  }
});

test("the shared brand lockup hides Travel below 360px only in the public header", async ({ page }) => {
  await page.goto("/");
  const wordmark = page.getByRole("banner").locator("[data-brand-wordmark]");
  await expect(wordmark).toContainText("NIHO");
  await expect(wordmark).toContainText("Travel");
  const travel = wordmark.locator(":scope > span").nth(1);

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(wordmark).toHaveCSS("font-size", "19px");
  await expect(page.getByRole("contentinfo").locator("[data-brand-wordmark]")).toHaveCSS("font-size", "19px");
  await page.setViewportSize({ width: 479, height: 780 });
  await expect(wordmark).toHaveCSS("font-size", "16.5px");
  await expect(wordmark.locator(":scope > span").first()).toHaveCSS("letter-spacing", "1.32px");
  await page.setViewportSize({ width: 359, height: 780 });
  expect(await travel.evaluate((element) => getComputedStyle(element).position)).toBe("absolute");
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await travel.evaluate((element) => getComputedStyle(element).position)).toBe("static");
});

test("the Japanese experience title is softened and keeps コミュニティディナー together at 390px", async ({ page }) => {
  await page.goto("/experiences");
  await page.setViewportSize({ width: 390, height: 844 });
  const titleText = "鎌倉の住民と作って囲むコミュニティディナー";
  await page.evaluate((text) => {
    document.documentElement.lang = "ja";
    document.body.innerHTML = `<main class="pt-5"><div class="container-page"><h1 class="experience-title-ja max-[399px]:-mx-2 max-[399px]:w-[calc(100%+1rem)] text-[1.8125rem] sm:text-[2.75rem]">${text}</h1></div></main>`;
  }, titleText);
  const title = page.getByRole("heading", { level: 1, name: titleText });
  await expect(title).toHaveCSS("font-weight", "500");
  await expect(title).toHaveCSS("font-size", "29px");
  await expect(title).toHaveCSS("letter-spacing", "0.58px");
  await expect(title).toHaveCSS("font-feature-settings", /palt/);
  const lines = await title.evaluate((element) => {
    const style = getComputedStyle(element);
    const range = document.createRange();
    const text = element.firstChild!;
    const fullText = text.textContent!;
    const phraseStart = fullText.indexOf("コミュニティディナー");
    range.setStart(text, phraseStart);
    range.setEnd(text, phraseStart + "コミュニティディナー".length);
    return {
      count: Math.round(element.getBoundingClientRect().height / Number.parseFloat(style.lineHeight)),
      phraseLines: range.getClientRects().length,
      lineHeight: style.lineHeight,
    };
  });
  expect(Number.parseFloat(lines.lineHeight)).toBeCloseTo(40.6, 0);
  expect(lines.count).toBe(2);
  expect(lines.phraseLines).toBe(1);
});
