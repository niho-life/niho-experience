import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { TrackView, TrackedLink } from "@/components/Analytics";
import { Photo } from "@/components/Photo";
import { buttonClass } from "@/components/ui";
import { config } from "@/lib/config";
import { safeHttpsUrl } from "@/lib/safe-url";
import { publicMetadata } from "@/lib/public-metadata";
import { nihoIdOrNull } from "@/lib/host/providers";
import { HOST_EMAIL_SIGN_IN_PATH, HOST_LOGIN_PATH, HOST_START_PATH, HOST_TERMS_PATH, hostLandingPath } from "@/lib/host/routes";
import { isHostMock, readHostSession } from "@/lib/host/server";
import type { SiteLocale } from "@/lib/localized-content";
import { englishAlternates, japaneseStaticMetadata } from "@/lib/locale-metadata";
import { groupInquiryOpen } from "@/lib/group-inquiry-links";
import { inquiryHref } from "@/lib/group-inquiry-entry";
import { hostRecruitCopy, type HostRecruitCopy } from "@/lib/host-recruit";
import { translationAvailable } from "@/lib/translation/availability";
import { listSitePublicExperiences, type SitePublicExperience } from "@/lib/experience/site-publications";

type SearchParams = Record<string, string | string[] | undefined>;

export async function englishHostMetadata(): Promise<Metadata> {
  return { ...publicMetadata("Host an experience with NIHO", "Share a meal, a craft or a favorite walk with travelers in Kamakura. Registering and publishing a page are free. Choose NIHO Support (15%) or Independent (10%) for each experience.", `${config.siteUrl}/host`), alternates: await englishAlternates("/host") };
}

export async function japaneseHostMetadata(): Promise<Metadata> {
  try { return await japaneseStaticMetadata("host"); }
  catch { return { title: "Japanese host page unavailable", robots: { index: false, follow: false } }; }
}

/**
 * The host console's entry for this page (#889): a signed-in person who just opened the page is not sent away (they may want to read it); the page shows
 * 「ホスト画面へ」 above instead. A signed-in person coming BACK (a `providerId`, or Stripe's `connect=return|refresh`) is sent on to the screen as before.
 * Everyone else gets a sign-in link. Only a well-formed `providerId` is carried over.
 */
export async function hostConsoleEntry(query: SearchParams): Promise<{ loginHref?: string; signedInHref?: string } | null> {
  if (!config.hostConsoleEnabled) return null;
  const providerId = nihoIdOrNull(query.providerId);
  let signedIn = false;
  try { signedIn = (await readHostSession()) !== null; } catch { signedIn = false; }
  if (signedIn) {
    const landing = hostLandingPath(providerId, query.connect);
    if (providerId !== null || query.connect === "return" || query.connect === "refresh") redirect(landing);
    return { signedInHref: landing };
  }
  const params = new URLSearchParams();
  if (providerId) params.set("providerId", providerId);
  if (isHostMock() && query.mock === "empty") params.set("mock", "empty");
  return { loginHref: params.size ? `${HOST_LOGIN_PATH}?${params}` : config.hostNihoLoginEnabled ? HOST_EMAIL_SIGN_IN_PATH : HOST_LOGIN_PATH };
}

/** NIHO's public support address, used when the inquiry form is closed (the same address as the booking help page). */
const LISTING_MAIL_HREF = "mailto:info@niho.life?subject=NIHO%20Travel%20%E4%BD%93%E9%A8%93%E3%81%AE%E6%8E%B2%E8%BC%89%E3%81%AE%E7%9B%B8%E8%AB%87";

/** The published experiences to show (up to four): a real photo and the title as published. Never a stand-in. Empty when the catalog cannot be read. */
async function publishedExamples(locale: SiteLocale): Promise<{ slug: string; title: string; photo: { url: string; alt: string } }[]> {
  let items: readonly SitePublicExperience[];
  try { items = (await listSitePublicExperiences(locale)).experiences; }
  catch { return []; }
  const examples: { slug: string; title: string; photo: { url: string; alt: string } }[] = [];
  for (const { publication } of items) {
    const photo = publication.photos[0];
    const title = locale === "ja" ? publication.japanese?.title : publication.publicTitle;
    if (!photo || !title) continue;
    examples.push({ slug: publication.slug, title, photo: { url: photo.src, alt: locale === "ja" ? photo.altJa || title : photo.alt || title } });
    if (examples.length === 4) break;
  }
  return examples;
}

function Actions({ copy, locale, startHref, consultHref, signupMode, loginHref, place }: {
  copy: HostRecruitCopy; locale: SiteLocale; startHref: string | null; consultHref: string | null; signupMode: string; loginHref: string | undefined; place: "hero" | "closing";
}) {
  const track = { signup_mode: signupMode };
  return <>
    <div className={`flex flex-wrap gap-3 ${place === "closing" ? "justify-center" : ""}`}>
      {startHref
        ? <>
          <TrackedLink href={startHref} event="host_start" props={track} className={buttonClass("primary", "max-sm:w-full sm:min-w-52")}>{copy.actions.start}</TrackedLink>
          {consultHref ? <a href={consultHref} className={buttonClass("secondary", "max-sm:w-full sm:min-w-44")}>{copy.actions.consult}</a> : null}
        </>
        : consultHref ? <TrackedLink href={consultHref} event="host_start" props={track} className={buttonClass("primary", "max-sm:w-full sm:min-w-52")}>{copy.actions.consultOnly}</TrackedLink> : null}
    </div>
    {place === "hero" ? <p className="mt-4 text-muted text-meta">
      {startHref ? <>{copy.actions.freeNote} </> : null}
      {loginHref ? <>{copy.actions.loginPrompt} <a href={loginHref} className="inline-flex min-h-11 items-center text-ink underline underline-offset-4 hover:text-moss">{copy.actions.login}</a></> : null}
    </p> : null}
    {place === "hero" && locale === "en" && startHref && copy.actions.hostConsoleLanguage ? <p className="mt-1 text-muted text-meta">{copy.actions.hostConsoleLanguage}</p> : null}
  </>;
}

function Section({ id, title, children, className = "" }: { id: string; title: string; children: React.ReactNode; className?: string }) {
  return <section aria-labelledby={id} className={`pt-14 lg:pt-20 ${className}`}>
    <h2 id={id} className="text-title">{title}</h2>
    <div className="mt-6">{children}</div>
  </section>;
}

function Compare({ copy }: { copy: HostRecruitCopy["compare"] }) {
  const plans = [{ ...copy.support, key: "support" as const, example: copy.exampleSupport }, { ...copy.independent, key: "independent" as const, example: copy.exampleIndependent }];
  return <>
    <table className="w-full border-collapse text-left max-md:hidden">
      <thead>
        <tr>
          <th scope="col" className="w-[28%] pb-4"><span className="sr-only">{copy.title}</span></th>
          {plans.map((plan) => <th key={plan.key} scope="col" className="pb-4 pr-6 align-bottom"><span className="block text-heading">{plan.name}</span><span className="mt-0.5 block font-normal text-muted text-meta">{plan.rate}</span></th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-line border-y border-line">
        {copy.rows.map((row) => <tr key={row.label}>
          <th scope="row" className="py-5 pr-6 align-top font-normal text-muted text-meta">{row.label}</th>
          <td className="py-5 pr-6 align-top text-body">{row.support}</td>
          <td className="py-5 pr-6 align-top text-body">{row.independent}</td>
        </tr>)}
        <tr>
          <th scope="row" className="py-5 pr-6 align-top font-normal text-muted text-meta">{copy.exampleLabel}</th>
          <td className="py-5 pr-6 align-top text-heading">{copy.exampleSupport}</td>
          <td className="py-5 pr-6 align-top text-heading">{copy.exampleIndependent}</td>
        </tr>
      </tbody>
    </table>
    <div className="md:hidden"><div className="grid gap-4">
      {plans.map((plan) => <article key={plan.key} className="rounded-[var(--radius-card)] border border-line p-6">
        <h3 className="text-heading">{plan.name}</h3>
        <p className="mt-0.5 text-muted text-meta">{plan.rate}</p>
        <dl className="mt-5 grid gap-4">
          {copy.rows.map((row) => <div key={row.label}>
            <dt className="text-muted text-meta">{row.label}</dt>
            <dd className="mt-0.5 text-body">{plan.key === "support" ? row.support : row.independent}</dd>
          </div>)}
          <div>
            <dt className="text-muted text-meta">{copy.exampleLabel}</dt>
            <dd className="mt-0.5 text-heading">{plan.example}</dd>
          </div>
        </dl>
      </article>)}
    </div></div>
    <p className="mt-4 text-muted text-meta">{copy.note}</p>
  </>;
}

/**
 * The host recruiting page, one component for both languages (#889, #658): the answers a person asks, in order. The Japanese page and the English one
 * differ only in words (and the English page says once that the host dashboard is in Japanese). The plan facts are the two plans in
 * docs/experience-sales-plans.md. No promise of reply time, income or days to publish.
 */
export async function HostPageContent({ searchParams, locale }: { searchParams: Promise<SearchParams>; locale: SiteLocale }) {
  // 英訳が使えない設定のときは、「英語に翻訳できます」と書かない（#912）。
  const copy = hostRecruitCopy(locale, { translation: translationAvailable() });
  const selfRegistration = config.hostSelfRegistrationEnabled === true;
  const consoleEntry = await hostConsoleEntry(await searchParams);
  const examples = await publishedExamples(locale);
  const contactUrl = safeHttpsUrl(config.hostPilotContactUrl);
  const consultHref = groupInquiryOpen() ? inquiryHref(locale, { type: "LISTING", from: "LISTING" }) : contactUrl ?? LISTING_MAIL_HREF;
  const startHref = selfRegistration ? HOST_START_PATH : null;
  const signupMode = selfRegistration ? "open" : locale === "ja" ? "ja" : "pilot";
  const loginHref = consoleEntry?.loginHref;
  const salesTerms = config.nihoSupportSalesEnabled === true;
  return <>
    <TrackView event="host_view" props={{ signup_mode: selfRegistration ? "open" : "pilot" }} />
    <div className="container-page max-w-[70rem] pb-24">
      {consoleEntry?.signedInHref
        ? <p className="mt-5 flex flex-wrap items-center justify-between gap-x-4 rounded-2xl bg-sand px-5 py-2 text-body">
          <span className="py-2">{copy.actions.signedIn}</span>
          <a href={consoleEntry.signedInHref} className="inline-flex min-h-11 items-center text-ink underline underline-offset-4 hover:text-moss">{copy.actions.toConsole}</a>
        </p> : null}

      <header className="grid items-center gap-8 pt-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,22rem)] lg:gap-10 lg:pt-14">
        <div className="order-2 lg:order-1">
          <h1 className="whitespace-pre-line text-display">{copy.hero.title}</h1>
          <p className="mt-4 max-w-[36rem] text-muted text-heading text-pretty [word-break:auto-phrase]">{copy.hero.lead}</p>
          <div className="mt-8"><Actions copy={copy} locale={locale} startHref={startHref} consultHref={consultHref} signupMode={signupMode} loginHref={loginHref} place="hero" /></div>
          <p className="mt-6 max-w-[34rem] text-muted text-meta text-pretty [word-break:auto-phrase]">{copy.account}</p>
        </div>
        <div className="order-1 lg:order-2">
          <Photo image={{ url: "/sample/photos/niho-cd-kitchen-together.jpg", alt: copy.hero.photoAlt }} alt={copy.hero.photoAlt} priority sizes="(min-width: 64rem) 464px, 100vw" aspect="max-lg:aspect-[4/3] lg:aspect-[4/5]" rounded="rounded-[24px]" />
        </div>
      </header>

      {examples.length ? <Section id="host-examples" title={copy.examplesTitle}>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-8 lg:grid-cols-4 lg:gap-x-6">
          {examples.map((example) => <li key={example.slug}>
            <Link href={`${locale === "ja" ? "/ja" : ""}/experiences/${encodeURIComponent(example.slug)}`} className="group block">
              <Photo image={example.photo} alt="" sizes="(min-width: 64rem) 260px, 50vw" aspect="aspect-[4/3]" rounded="rounded-[20px]" />
              <span className="mt-3 block text-body group-hover:underline group-hover:underline-offset-4">{example.title}</span>
            </Link>
          </li>)}
        </ul>
      </Section> : null}

      <Section id="host-steps" title={copy.stepsTitle}>
        <ol className="grid max-w-[42rem] gap-6">
          {copy.steps.map((step, index) => <li key={step.title} className="flex gap-4">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-leaf-pale text-moss text-body">{index + 1}</span>
            <span><b className="block text-heading font-strong">{step.title}</b><span className="mt-1 block text-muted">{step.body}</span></span>
          </li>)}
        </ol>
      </Section>

      <Section id="host-compare" title={copy.compare.title}><Compare copy={copy.compare} /></Section>

      <Section id="host-help" title={copy.helpTitle}>
        <ul className="grid gap-6 md:grid-cols-3 md:gap-8">
          {copy.help.map((item) => <li key={item.title}><b className="block text-heading font-strong">{item.title}</b><span className="mt-1 block text-muted">{item.body}</span></li>)}
        </ul>
      </Section>

      <Section id="host-questions" title={copy.questionsTitle} className="max-w-[48rem]">
        <div className="border-t border-line">
          {copy.questions.map((item) => <details key={item.question} className="group border-b border-line">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-4 text-body [&::-webkit-details-marker]:hidden">
              <span>{item.question}</span>
              <svg className="ico size-5 shrink-0 transition-transform group-open:rotate-180" viewBox="0 0 24 24" aria-hidden><path d="M7 10l5 5 5-5" /></svg>
            </summary>
            <p className="pb-5 text-muted">{item.answer}</p>
          </details>)}
        </div>
      </Section>

      <section aria-labelledby="host-closing" className="mt-16 rounded-[24px] bg-leaf-pale px-6 py-12 text-center sm:px-10 lg:mt-20">
        <h2 id="host-closing" className="text-title">{copy.closing}</h2>
        <div className="mt-6"><Actions copy={copy} locale={locale} startHref={startHref} consultHref={consultHref} signupMode={signupMode} loginHref={loginHref} place="closing" /></div>
      </section>
      {selfRegistration || salesTerms ? <p className="mt-6 flex flex-wrap gap-x-6 gap-y-1 text-muted text-meta">
        {/* ホスト規約のページは、ホストの自分での登録が開いていないと 404。開いていないときはリンクを出さない。 */}
        {selfRegistration ? <Link href={HOST_TERMS_PATH} className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-ink">{copy.legal.hostTerms}</Link> : null}
        {salesTerms ? <>
          <Link href="/host/terms/sales/niho-support" className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-ink">{copy.legal.supportTerms}</Link>
          <Link href="/host/terms/sales/independent" className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-ink">{copy.legal.independentTerms}</Link>
        </> : null}
      </p> : null}
    </div>
  </>;
}
