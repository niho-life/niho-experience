import { existsSync, readFileSync, readdirSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NIHO_SANS_FAMILY, NIHO_SANS_FONT_FACES, NIHO_SANS_ROLE_VARIABLES } from "./niho-sans";

/*
 * 日本語の画面はヒラギノ角ゴ＋Nunito（#670）。英語のサイトは Fraunces＋Nunito。
 * 描画の結果は e2e（host-screens・write-ui・english-type）が確かめる。
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const css = read("../app/globals.css");
const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
const squash = (text: string) => text.replace(/\s+/g, "").replace(/;$/, "");
const block = (selector: string) => {
  const start = rules.indexOf(selector);
  expect(start, selector).toBeGreaterThan(-1);
  return rules.slice(rules.indexOf("{", start) + 1, rules.indexOf("}", start));
};
const declaration = (body: string, name: string) => squash(new RegExp(`${name}:([^;]+)`).exec(body)?.[1] ?? "");
const faces = (text: string, family: string) => [...text.matchAll(/@font-face\s*\{([^}]*)\}/g)]
  .map((match) => match[1]!)
  .filter((body) => body.includes(`"${family}"`))
  .map((body) => ({ weight: declaration(body, "font-weight"), src: declaration(body, "src") }));

const repositoryRoot = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const sourceRoot = resolve(repositoryRoot, "apps/web/src");
const presentationSourceRoot = resolve(repositoryRoot, "packages/experience-presentation/src/v1");
const roleUsePatterns = {
  "text-size": /\btext-(?:xs|sm|base|lg|xl|[2-9]xl|[1-9]0xl)\b|\btext-\[(?:length:)?-?(?:\d+(?:\.\d+)?)(?:px|rem|em|vw|vh|%)?(?:\/[^\]]+)?\]/g,
  "font-weight": /\bfont-(?:medium|semibold|bold|extrabold|black)\b/g,
  "line-height": /\bleading-(?:none|tight|snug|normal|relaxed|loose|\d+(?:\/\d+)?|\[[^\]]+\])/g,
  "letter-spacing": /\btracking-(?:tighter|tight|normal|wide|wider|widest|\[[^\]]+\]|[a-z]+)\b/g,
  "legacy-text-color": /\btext-ink-soft\b/g,
} as const;
const sourceCssPatterns = {
  "css-font-size": /(?:^|[;{])\s*font-size\s*:\s*[^;{}]*?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|vw|vh|%)?\b/gi,
  "css-font-weight": /(?:^|[;{])\s*font-weight\s*:\s*[^;{}]*?\d+(?:\.\d+)?\b/gi,
};

const walk = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = resolve(directory, entry.name);
  return entry.isDirectory() ? walk(path) : [path];
});

const countsFor = (source: string, patterns: Record<string, RegExp>) => Object.fromEntries(
  Object.entries(patterns)
    .map(([name, pattern]) => [name, [...source.matchAll(pattern)].length] as const)
    .filter(([, count]) => count > 0),
);

const sourceLiterals = () => Object.fromEntries(
  [sourceRoot, presentationSourceRoot].flatMap(walk)
    .filter((path) => [".ts", ".tsx"].includes(extname(path)))
    // Tests contain forbidden class names as assertions and fixtures, not UI code.
    .filter((path) => !/\.(?:test|spec)\.tsx?$/.test(path))
    .map((path) => {
      const source = readFileSync(path, "utf8");
      const cssSource = source.replace(/@font-face\s*\{[^{}]*\}/g, "");
      return [
        relative(repositoryRoot, path).replaceAll("\\", "/"),
        { ...countsFor(source, roleUsePatterns), ...countsFor(cssSource, sourceCssPatterns) },
      ] as const;
    })
    .filter(([, counts]) => Object.keys(counts).length > 0),
);

const numericCssPatterns = {
  "font-size": /(?:^|[;{])\s*font-size\s*:\s*[^;{}]*?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|vw|vh|%)?\b/gi,
  "font-weight": /(?:^|[;{])\s*font-weight\s*:\s*[^;{}]*?\d+(?:\.\d+)?\b/gi,
};

const stylesheetLiterals = () => {
  const stylesheets = [
    ...walk(sourceRoot).filter((path) => extname(path) === ".css"),
    resolve(repositoryRoot, "packages/experience-presentation/src/v1/styles.source.css"),
  ].filter((path) => existsSync(path));
  return Object.fromEntries(stylesheets
    .map((path) => [
      relative(repositoryRoot, path).replaceAll("\\", "/"),
      countsFor(
        readFileSync(path, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/@font-face\s*\{[^{}]*\}/g, "")
          .replace(/@theme(?:\s+[^\s{]+)?\s*\{[^{}]*\}/g, ""),
        numericCssPatterns,
      ),
    ] as const)
    .filter(([, counts]) => Object.keys(counts).length > 0));
};

const typographyAllowlist = JSON.parse(read("./typography-directives.allowlist.json")) as {
  exceptions: Array<{ path: string; marker: string; reason: string }>;
  reasons: { globalsExceptions: string };
  source: Record<string, Record<string, number>>;
  stylesheets: Record<string, Record<string, number>>;
};

describe("日本語の画面の書体（NIHO Sans）", () => {
  it("NIHO Sans は端末の書体を名前で指し、本文は W3、操作は W4、体験の題は W5、見出しは W6", () => {
    expect(faces(rules, "NIHO Sans")).toEqual([
      { weight: "100400", src: 'local("HiraginoSansW3"),local("HiraginoSans-W3"),local("HiraginoKakuGothicProNW3"),local("HiraKakuProN-W3")' },
      { weight: "500600", src: 'local("HiraginoSansW4"),local("HiraginoSans-W4"),local("YuGothicMedium"),local("YuGothic-Medium"),local("NotoSansCJKJPMedium"),local("NotoSansCJKjp-Medium")' },
      { weight: "601699", src: 'local("HiraginoSansW5"),local("HiraginoSans-W5")' },
      { weight: "700900", src: 'local("HiraginoSansW6"),local("HiraginoSans-W6"),local("HiraginoKakuGothicProNW6"),local("HiraKakuProN-W6")' },
    ]);
    // 日本語の Web フォントを配信しない（globals.css の @font-face はどれも local() だけ）
    for (const [, body] of rules.matchAll(/@font-face\s*\{([^}]*)\}/g)) expect(body).not.toMatch(/url\(/);
  });

  it("日本語の画面は本文も見出しも NIHO Sans。手書きの中の日本語は縮めた角ゴ。公開サイトの部品のルートにも置く", () => {
    const ja = block('html[lang="ja"] .nexp-v1:lang(ja) {');
    expect(rules).toMatch(/html\[lang="ja"\],\s*html\[lang="ja"\] \[lang="ja"\],\s*html\[lang="ja"\] \.nexp-v1:lang\(ja\) \{/);
    expect(declaration(ja, "--font-sans")).toMatch(/^"NunitoVariable","NIHOSans","HiraginoSans"/);
    expect(declaration(ja, "--font-display")).toBe("var(--font-sans)");
    expect(declaration(ja, "--font-hand")).toBe('"CaveatVariable","NIHOHandJA","BradleyHand",cursive');
    const hand = faces(rules, "NIHO Hand JA");
    expect(hand).toHaveLength(1);
    expect(hand[0]!.src).toMatch(/^local\("HiraginoSansW3"\)/);
    expect(hand[0]!.src).not.toMatch(/Maru/i);
    expect(rules).not.toMatch(/Hiragino Maru|HiraMaru/i);
    expect(declaration(ja, "font-synthesis-weight")).toBe("none");
    expect(declaration(ja, "--font-weight-bold")).toBe("600");
    expect(declaration(ja, "--font-weight-extrabold")).toBe("600");
    expect(declaration(ja, "--font-weight-black")).toBe("700");
    expect(rules).toMatch(/html\[lang="ja"\] :is\(h1, h2, h3\):not\(:lang\(en\)\) \{\s*font-weight: var\(--weight-title\)/);
    expect(block('html[lang="ja"] :is(h1, h2, h3).font-semibold:not(:lang(en)) {')).toContain("font-weight: var(--weight-label)");
    expect(rules).not.toContain(':is(h1, h2, h3).font-bold');
    expect(rules).toMatch(/size-adjust:\s*\d+%/);
  });

  it("日本語の体験詳細の題名だけは W5・29/44px・1.4 行・0.02em・palt にする", () => {
    const title = block('html[lang="ja"] h1.experience-title-ja:not(:lang(en)) {');
    expect(declaration(title, "font-weight")).toBe("var(--weight-experience-title)");
    expect(rules).toMatch(/--weight-experience-title:\s*650/);
    expect(declaration(title, "line-height")).toBe("1.4");
    expect(declaration(title, "letter-spacing")).toBe("0.02em");
    expect(declaration(title, "font-feature-settings")).toBe('"palt"');
    expect(read("../components/pages/SitePublicationPage.tsx")).toMatch(
      /"experience-title-ja[^"]*text-\[1\.8125rem\][^"]*sm:text-\[2\.75rem\]"/,
    );
  });

  it("lang=\"en\" の所（ホストのプレビュー、英語の記事を書く欄）は、英語のサイトと同じ書体（@theme の値）に戻す", () => {
    const theme = block("@theme static {");
    const en = block('html[lang="ja"] .nexp-v1:lang(en) {');
    for (const name of ["--font-sans", "--font-display", "--font-hand"]) expect(declaration(en, name), name).toBe(declaration(theme, name));
    expect(declaration(en, "--font-weight-bold")).toBe("700");
    expect(declaration(en, "--font-weight-extrabold")).toBe("800");
    expect(declaration(en, "--font-weight-black")).toBe("900");
    // 英語のサイトのトークン（@theme）は丸ゴにしない
    expect(declaration(theme, "--font-display")).toMatch(/^"FrauncesVariable"/);
    expect(declaration(theme, "--font-sans")).not.toContain("NIHO");
  });

  it("utilities（leading-*・tracking-*）に勝たないよう、トークンと見出しの字間・行間は base の層に置く", () => {
    const base = rules.slice(rules.indexOf("@layer base {"));
    expect(base).toContain('html[lang="ja"],');
    expect(base).toContain('html[lang="ja"] :is(h1, h2, h3):not(:lang(en))');
  });

  it("単独ページの文字役割は globals.css と同じ", () => {
    expect(faces(NIHO_SANS_FONT_FACES, "NIHO Sans")).toEqual(faces(rules, "NIHO Sans"));
    const ja = declaration(block('html[lang="ja"] .nexp-v1:lang(ja) {'), "--font-sans");
    expect(`"NunitoVariable",${squash(NIHO_SANS_FAMILY)}`).toBe(ja);
    const roleVariables = NIHO_SANS_ROLE_VARIABLES.replace(/\s+/g, "");
    const standaloneRoles = {
      display: ["clamp(2.125rem,7vw,4.875rem)", "1.1", "700"],
      title: ["1.75rem", "1.25", "700"],
      section: ["1.375rem", "1.3", "700"],
      heading: ["1.125rem", "1.3", "700"],
      body: ["1rem", "1.5", "300"],
      label: ["1rem", "1.25", "600"],
      action: ["1rem", "1.25", "600"],
      "action-sm": ["0.875rem", "1.3", "600"],
      meta: ["0.875rem", "1.43", "300"],
      nav: ["0.875rem", "1.3", "600"],
      caption: ["0.75rem", "1.33", "300"],
    } as const;
    for (const [name, [size, lineHeight, weight]] of Object.entries(standaloneRoles)) {
      expect(declaration(roleVariables, `--text-${name}`), name).toBe(size);
      expect(declaration(roleVariables, `--text-${name}--line-height`), name).toBe(lineHeight);
      expect(declaration(roleVariables, `--text-${name}--font-weight`), name).toBe(weight);
    }
    expect(declaration(roleVariables, "--font-weight-strong")).toBe("700");
    for (const path of ["../app/(host)/host/auth/invite/route.ts", "../app/(host)/host/auth/open/route.ts", "../app/(host)/host/auth/team-invite/route.ts", "./host/service-worker.ts"]) {
      const source = read(path);
      expect(source, path).toContain("${NIHO_SANS_FONT_FACES}");
      expect(source, path).toContain("${NIHO_SANS_ROLE_VARIABLES}");
      expect(source, path).toContain("font-family:${NIHO_SANS_FAMILY}");
      expect(source, path).toMatch(/h1\{[^}]*font-size:var\(--text-title\)/);
      expect(source, path).toMatch(/button\{[^}]*font-weight:var\(--text-action--font-weight\)/);
    }
  });

  it("どの layout も Zen Maru Gothic（#612 の見出しの Web フォント）を読まない", () => {
    for (const path of ["../app/(ja)/ja/layout.tsx", "../app/(host)/host/layout.tsx", "../app/(write)/layout.tsx", "../app/(admin)/admin/layout.tsx", "../app/(site)/layout.tsx"]) {
      const layout = read(path);
      expect(layout, path).not.toContain("zen-maru-gothic");
      expect(layout, path).toContain("globals.css");
    }
    const pkg = JSON.parse(read("../../package.json")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies["@fontsource/zen-maru-gothic"]).toBeUndefined();
  });

  it("英語のプレビューと英語の記事を書く欄は lang を持つ", () => {
    expect(read("../components/host/HostExperiencePreview.tsx")).toMatch(/<div lang="en"><PresentationRootV1/);
    const editor = read("../components/write/WriteEditor.tsx");
    expect(editor).toContain('id="write-title" lang={japanese ? "ja" : "en"}');
    expect(editor).toContain('language={japanese ? "ja" : "en"}');
    expect(read("../components/write/WriteRichTextEditor.tsx")).toContain("<EditorContent editor={editor} lang={language} />");
  });

  it("11の文字役割が1か所にあり、画面幅と lang に応じた値を使う", () => {
    const theme = block("@theme static {");
    const roles = {
      display: ["clamp(2.125rem,7vw,4.875rem)", "1.1"],
      title: ["1.75rem", "1.25"],
      section: ["1.375rem", "1.3"],
      heading: ["1.125rem", "1.3"],
      body: ["1rem", "1.5"],
      label: ["1rem", "1.25"],
      action: ["1rem", "1.25"],
      "action-sm": ["0.875rem", "1.3"],
      meta: ["0.875rem", "1.43"],
      nav: ["0.875rem", "1.3"],
      caption: ["0.75rem", "1.33"],
    } as const;
    for (const [name, [size, lineHeight]] of Object.entries(roles)) {
      expect(declaration(theme, `--text-${name}`), name).toBe(size);
      expect(declaration(theme, `--text-${name}--line-height`), name).toBe(lineHeight);
      expect(declaration(theme, `--text-${name}--font-weight`), name).toBe(`var(--weight-${name})`);
      expect(declaration(theme, `--text-${name}--letter-spacing`), name).toBe("0em");
    }
    expect(declaration(theme, "--font-weight-strong")).toBe("var(--weight-strong)");
    expect(rules).toMatch(/html\[lang="ja"\]\s*\{[^}]*--weight-body:\s*300/);
    expect(rules).toMatch(/:root\s*\{[^}]*--weight-action:\s*800/);
    expect(rules).toContain('line-break: strict');
    expect(rules).toContain('text-wrap: pretty');
    expect(rules).toContain('word-break: auto-phrase');
    expect(rules).toContain('--color-ink: #222222');
    expect(rules).toContain('--color-muted: #6a6a6a');

    const japanese = block('html[lang="ja"] {');
    const english = block('html[lang="ja"] .nexp-v1:lang(en) {');
    const jaWeights = { display: 700, title: 700, section: 700, heading: 700, body: 300, label: 600, action: 600, "action-sm": 600, meta: 300, nav: 600, caption: 300, strong: 700 };
    const enWeights = { display: 400, title: 400, section: 400, heading: 400, body: 400, label: 700, action: 800, "action-sm": 800, meta: 400, nav: 700, caption: 400, strong: 800 };
    for (const [name, weight] of Object.entries(jaWeights)) expect(declaration(japanese, `--weight-${name}`), `ja ${name}`).toBe(String(weight));
    for (const [name, weight] of Object.entries(enWeights)) expect(declaration(english, `--weight-${name}`), `en ${name}`).toBe(String(weight));
  });

  it("役割で表現できない文字指定だけを理由付き許可リストで固定する", () => {
    expect(typographyAllowlist.reasons.globalsExceptions).toContain("手書き");
    expect(typographyAllowlist.reasons.globalsExceptions).toContain("#765");
    expect(sourceLiterals()).toEqual(typographyAllowlist.source);
    expect(stylesheetLiterals()).toEqual(typographyAllowlist.stylesheets);
    const exceptionPaths = new Set(typographyAllowlist.exceptions.map(({ path }) => path));
    for (const path of [...Object.keys(typographyAllowlist.source), ...Object.keys(typographyAllowlist.stylesheets)]) {
      expect(exceptionPaths.has(path), `${path} に対応する理由付き例外`).toBe(true);
    }
    for (const exception of typographyAllowlist.exceptions) {
      expect(exception.reason.length, exception.path).toBeGreaterThan(12);
      expect(readFileSync(resolve(repositoryRoot, exception.path), "utf8"), exception.path).toContain(exception.marker);
    }
  });
});
