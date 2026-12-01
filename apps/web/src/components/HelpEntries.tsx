/**
 * The three things a guest most often comes to Help for (#886): look at their booking, ask for the email again, cancel or change. All three go to
 * the booking lookup (`/bookings`), where an email address gets a fresh link to each booking; the contact questions come under them.
 * `/bookings` is one page for both languages (`?lang=ja` makes it Japanese), so these are plain links, not the localized ones.
 */
const ENTRIES = {
  en: {
    label: "About your booking",
    href: "/bookings",
    items: [
      { title: "Check my booking", hint: "Enter your email and we'll send you the link." },
      { title: "I didn't get the email", hint: "Ask for the link again. Check your spam folder too." },
      { title: "Cancel or change", hint: "Open your booking to see your options." },
    ],
  },
  ja: {
    label: "ご予約のこと",
    href: "/bookings?lang=ja",
    items: [
      { title: "予約を確認する", hint: "メールアドレスを入れると、確認リンクをお送りします。" },
      { title: "メールが届かない", hint: "確認リンクをもう一度送れます。迷惑メールも見てください。" },
      { title: "取消・変更", hint: "予約ページで、方法を確認できます。" },
    ],
  },
} as const;

export function HelpEntries({ locale }: { locale: "en" | "ja" }) {
  const { label, href, items } = ENTRIES[locale];
  return <nav aria-label={label}>
    <ul className="grid gap-3 sm:grid-cols-3">
      {items.map((item) => <li key={item.title}>
        <a href={href} className="flex h-full min-h-24 flex-col justify-start rounded-[var(--radius-card)] border border-line bg-white p-5 hover:bg-sand">
          <span className="text-heading">{item.title}</span>
          <span className="mt-1 text-muted text-meta">{item.hint}</span>
        </a>
      </li>)}
    </ul>
  </nav>;
}
