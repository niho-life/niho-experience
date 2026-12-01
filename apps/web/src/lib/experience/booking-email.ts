/*
 * メールアドレスのよくある打ち間違いを、提案する (#884)。直すのは本人（勝手に書き換えない）。
 * 知らないドメインは、そのまま受ける: 会社や学校のアドレスを間違いだと言わない。よく使われるドメインに、1〜2字違いのときだけ提案する。
 */

const COMMON_DOMAINS = [
  "gmail.com", "yahoo.co.jp", "yahoo.com", "icloud.com", "outlook.com", "outlook.jp", "hotmail.com", "hotmail.co.jp", "live.com", "live.jp",
  "docomo.ne.jp", "ezweb.ne.jp", "au.com", "softbank.ne.jp", "i.softbank.jp", "nifty.com", "me.com", "aol.com", "msn.com",
] as const;

/** Real domains that look like a typo of a common one. They are never "corrected". */
const REAL_DOMAINS = new Set(["mail.com", "gmx.com", "gmx.net", "zoho.com", "proton.me", "protonmail.com", "fastmail.com", "hey.com", "yandex.com", "ymail.com", "rocketmail.com", "mac.com", "gmail.co.jp"]);

/** Edit distance with swapped neighbours counted as one (`gmial` → `gmail`). */
function distance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i]![j] = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i]![j] = Math.min(rows[i]![j]!, rows[i - 2]![j - 2]! + 1);
    }
  }
  return rows[a.length]![b.length]!;
}

/** The address with its domain corrected, or null when it looks right (or is not one we can say anything about). */
export function suggestEmailFix(email: string): string | null {
  const text = email.trim();
  const at = text.lastIndexOf("@");
  if (at < 1 || text.indexOf("@") !== at) return null;
  const local = text.slice(0, at);
  const domain = text.slice(at + 1).toLowerCase();
  if (!domain.includes(".") || domain.length < 5 || /\s/.test(domain) || /\s/.test(local)) return null;
  if ((COMMON_DOMAINS as readonly string[]).includes(domain) || REAL_DOMAINS.has(domain)) return null;
  let best: { domain: string; distance: number } | null = null;
  for (const candidate of COMMON_DOMAINS) {
    const found = distance(domain, candidate);
    if (found <= 2 && (best === null || found < best.distance)) best = { domain: candidate, distance: found };
  }
  return best ? `${local}@${best.domain}` : null;
}
