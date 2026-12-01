/*
 * メールアドレスのよくある打ち間違いを、提案する (#884)。直すのは本人（勝手に書き換えない）。
 * 知らないドメインは、そのまま受ける: 会社や学校のアドレスを間違いだと言わない。よく使われるドメインに、1〜2字違いのときだけ提案する。
 */

/**
 * 提案の元にするドメイン。短いもの（au.com・me.com・msn.com・aol.com・live.jp）は入れない: 1字違いの別の実在のドメイン（qq.com・hp.com・nec.com・
 * live.fr …）に、他人のアドレスを提案してしまい、予約のメールが他人に届きうる。
 */
const COMMON_DOMAINS = [
  "gmail.com", "yahoo.co.jp", "yahoo.com", "icloud.com", "outlook.com", "outlook.jp", "hotmail.com", "hotmail.co.jp", "live.com",
  "docomo.ne.jp", "ezweb.ne.jp", "softbank.ne.jp", "nifty.com",
] as const;

/** Real domains that look like a typo of a common one. They are never "corrected". */
const REAL_DOMAINS = new Set([
  "mail.com", "email.com", "gmx.com", "gmx.net", "zoho.com", "proton.me", "protonmail.com", "fastmail.com", "hey.com", "yandex.com", "ymail.com",
  "rocketmail.com", "mac.com", "gmail.co.jp", "cloud.com", "life.com",
]);

/** 1 edit away: one letter more, one fewer, one different, or two neighbours swapped (`gmial` → `gmail`). */
function oneEditAway(a: string, b: string): boolean {
  if (a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const different = [...a].map((letter, index) => (letter === b[index] ? -1 : index)).filter((index) => index >= 0);
    if (different.length === 1) return true;
    return different.length === 2 && different[1] === different[0]! + 1 && a[different[0]!] === b[different[1]!] && a[different[1]!] === b[different[0]!];
  }
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  for (let index = 0; index < longer.length; index += 1) if (longer.slice(0, index) + longer.slice(index + 1) === shorter) return true;
  return false;
}

/**
 * The address with its domain corrected, or null when it looks right (or is not one we can say anything about).
 * Only a typo in the name of a common domain (one letter, or two swapped) is corrected, and only when the rest of the domain is the same:
 * a different ending (`live.fr`, `outlook.de`, `gmail.con`) is never "fixed", and a short domain is never suggested.
 */
export function suggestEmailFix(email: string): string | null {
  const text = email.trim();
  const at = text.lastIndexOf("@");
  if (at < 1 || text.indexOf("@") !== at) return null;
  const local = text.slice(0, at);
  const domain = text.slice(at + 1).toLowerCase();
  if (!domain.includes(".") || domain.length < 5 || /\s/.test(domain) || /\s/.test(local)) return null;
  if ((COMMON_DOMAINS as readonly string[]).includes(domain) || REAL_DOMAINS.has(domain)) return null;
  const dot = domain.indexOf(".");
  const [label, rest] = [domain.slice(0, dot), domain.slice(dot)];
  if (label.length < 3) return null;
  const matches = COMMON_DOMAINS.filter((candidate) => {
    const candidateDot = candidate.indexOf(".");
    return candidate.slice(candidateDot) === rest && candidate.slice(0, candidateDot).length >= 4 && oneEditAway(label, candidate.slice(0, candidateDot));
  });
  // Two domains that fit equally well: say nothing rather than guess.
  return matches.length === 1 ? `${local}@${matches[0]}` : null;
}
