import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TrackView, TrackedLink } from "@/components/Analytics";
import { buttonClass } from "@/components/ui";
import { config } from "@/lib/config";
import { safeHttpsUrl } from "@/lib/safe-url";
import { publicMetadata } from "@/lib/public-metadata";
import { nihoIdOrNull } from "@/lib/host/providers";
import { HOST_EMAIL_SIGN_IN_PATH, HOST_LOGIN_PATH, HOST_START_PATH, hostLandingPath } from "@/lib/host/routes";
import { isHostMock, readHostSession } from "@/lib/host/server";
import type { SiteLocale } from "@/lib/localized-content";
import { englishAlternates, japaneseStaticMetadata } from "@/lib/locale-metadata";
import { groupInquiryOpen } from "@/lib/group-inquiry-links";
import { inquiryHref } from "@/lib/group-inquiry-entry";
import { HOST_PAGE, HOST_PLANS, HOST_TWO_PLAN_PAGE, HOST_TWO_PLANS } from "@/lib/ja-service-copy";
import { HOST_PAGE_EN, HOST_PLANS_EN, HOST_TWO_PLAN_PAGE_EN, HOST_TWO_PLANS_EN } from "@/lib/host-text";
import type { HostPageContentCopy, HostPlanCopy } from "@/lib/ja-service-copy";

type SearchParams = Record<string, string | string[] | undefined>;

export async function englishHostMetadata(): Promise<Metadata> {
  return { ...publicMetadata("Host an experience with NIHO", "Share a meal, a craft or a favorite walk with travelers in Kamakura. NIHO helps you prepare, list and take bookings.", `${config.siteUrl}/host`), alternates: await englishAlternates("/host") };
}

export async function japaneseHostMetadata(): Promise<Metadata> {
  try { return await japaneseStaticMetadata("host"); }
  catch { return { title: "Japanese host page unavailable", robots: { index: false, follow: false } }; }
}

/**
 * With HOST_CONSOLE_ENABLED, signed-in hosts go straight to the console and others get a sign-in link.
 * Only a well-formed `providerId` is carried over.
 */
export async function hostConsoleEntry(query: SearchParams): Promise<{ loginHref: string } | null> {
  if (!config.hostConsoleEnabled) return null;
  const providerId = nihoIdOrNull(query.providerId);
  let signedIn = false;
  try { signedIn = (await readHostSession()) !== null; } catch { signedIn = false; }
  if (signedIn) redirect(hostLandingPath(providerId, query.connect));
  const params = new URLSearchParams();
  if (providerId) params.set("providerId", providerId);
  if (isHostMock() && query.mock === "empty") params.set("mock", "empty");
  return { loginHref: params.size ? `${HOST_LOGIN_PATH}?${params}` : config.hostNihoLoginEnabled ? HOST_EMAIL_SIGN_IN_PATH : HOST_LOGIN_PATH };
}

function HostPlans({ plans, copy }: { plans: readonly HostPlanCopy[]; copy: HostPageContentCopy }) {
  return <section aria-labelledby="host-plans-heading" className="py-6">
    <h2 id="host-plans-heading" className="text-[1.5rem]">{copy.plansTitle}</h2>
    <div className={`mt-5 grid gap-4 ${plans.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"}`}>
      {plans.map((plan) => <article key={plan.id} className={`flex flex-col rounded-[18px] border bg-white p-5 ${plan.highlight ? "border-moss" : "border-line"}`}>
        <h3 className="text-[1.25rem] leading-snug">{plan.name}</h3>
        <p className="mt-1"><b className="text-[1.5rem]">{plan.rate}</b> <small className="text-ink-soft">{copy.rateLabel}</small></p>
        <p className="mt-1 text-[0.9375rem] font-extrabold text-moss">{plan.seller}</p>
        <p className="mt-3 text-ink-soft">{plan.lead}</p>
        <h4 className="mt-4 text-[0.9375rem] font-extrabold">{copy.you}</h4>
        <ul className="mt-1 grid list-disc gap-1 pl-5 text-[0.9375rem] text-ink-soft">{plan.you.map((item) => <li key={item}>{item}</li>)}</ul>
        <h4 className="mt-4 text-[0.9375rem] font-extrabold">{copy.niho}</h4>
        <ul className="mt-1 grid list-disc gap-1 pl-5 text-[0.9375rem] text-ink-soft">{plan.niho.map((item) => <li key={item}>{item}</li>)}</ul>
      </article>)}
    </div>
    <p className="mt-3 text-sm text-ink-soft">{copy.switchNote}</p>
  </section>;
}

function HostStepsAndQuestions({ copy }: { copy: HostPageContentCopy }) {
  return <section className="grid gap-10 py-6 md:grid-cols-2">
    <div>
      <h2 className="text-[1.5rem]">{copy.stepsTitle}</h2>
      <ol className="mt-5 grid gap-4">
        {copy.steps.map((step, index) => <li key={step.title} className="flex gap-4">
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-leaf-pale font-extrabold text-moss">{index + 1}</span>
          <span><b className="block">{step.title}</b><span className="text-ink-soft">{step.body}</span></span>
        </li>)}
      </ol>
    </div>
    <div>
      <h2 className="text-[1.5rem]">{copy.questionsTitle}</h2>
      <div className="mt-4 border-t border-line">
        {copy.questions.map((item) => <details key={item.question} className="group border-b border-line">
          <summary className="flex min-h-11 cursor-pointer list-none items-center py-4 font-extrabold [&::-webkit-details-marker]:hidden">{item.question}</summary>
          <p className="pb-4 text-ink-soft">{item.answer}</p>
        </details>)}
      </div>
    </div>
  </section>;
}

const SELF_REGISTRATION_COPY = {
  ja: {
    label: "NIHOアカウントで始める",
    hint: "アカウントがなくても、その場で作れます。登録と体験ページの公開は無料です。受取口座はあとで設定できます。",
    stepsTitle: "体験を載せるまで",
    steps: [
      { title: "ホストとして登録", body: "NIHOアカウントでログインし、掲載名と連絡用のメールアドレスを登録します。" },
      { title: "体験ページをつくって公開", body: "写真と説明を用意して、日本語と英語で掲載できます。" },
      { title: "予約の受付を始める", body: "体験ごとに販売プランを選び、必要な設定を済ませます。" },
    ],
    closing: { title: "体験を載せてみませんか", body: "日程や受取口座は、体験ページをつくり始めてから設定できます。" },
  },
  en: {
    label: "Start with your NIHO account",
    hint: "You can create a NIHO account when you start. Registration and publishing an experience page are free. You can set up payouts later.",
    language: "The host dashboard is available in Japanese only.",
    stepsTitle: "How to list your experience",
    steps: [
      { title: "Register as a host", body: "Sign in with your NIHO account and enter your public name and contact email address." },
      { title: "Create and publish your page", body: "Add photos and a description. You can publish your page in Japanese and English." },
      { title: "Start taking bookings", body: "Choose a sales plan for each experience and complete the required setup." },
    ],
    closing: { title: "Ready to list an experience?", body: "You can set dates and arrange payouts after you start creating your page." },
  },
} as const;

/** One page structure for both languages; the Japanese plan and fee terms are also shown in English. */
export async function HostPageContent({ searchParams, locale }: { searchParams: Promise<SearchParams>; locale: SiteLocale }) {
  const selfRegistration = config.hostSelfRegistrationEnabled === true;
  const twoPlans = config.nihoSupportSalesEnabled || (config.apiMode === "mock" && selfRegistration);
  const [pageCopy, plans] = twoPlans
    ? locale === "ja" ? [HOST_TWO_PLAN_PAGE, HOST_TWO_PLANS] : [HOST_TWO_PLAN_PAGE_EN, HOST_TWO_PLANS_EN]
    : locale === "ja" ? [HOST_PAGE, HOST_PLANS] : [HOST_PAGE_EN, HOST_PLANS_EN];
  const consoleEntry = await hostConsoleEntry(await searchParams);
  const signup = SELF_REGISTRATION_COPY[locale];
  const copy = selfRegistration ? { ...pageCopy, stepsTitle: signup.stepsTitle, steps: signup.steps, closing: signup.closing } : pageCopy;
  const contactUrl = safeHttpsUrl(config.hostPilotContactUrl);
  const entryHref = selfRegistration ? HOST_START_PATH : groupInquiryOpen() ? inquiryHref(locale, { type: "LISTING", from: "LISTING" }) : contactUrl;
  const entryLabel = selfRegistration ? signup.label : copy.talk;
  const signupMode = selfRegistration ? "open" : "pilot";
  const loginHref = consoleEntry?.loginHref;
  const loginTitle = locale === "ja" ? "登録済みのホストの方" : "Already registered as a host?";
  const loginBody = locale === "ja" ? "ログインして体験、予約、売上を確認できます。" : "Sign in to see your experiences, bookings and sales.";
  return <>
    {locale === "en" ? <TrackView event="host_view" props={{ signup_mode: signupMode }} /> : null}
    <div className="mx-auto w-full max-w-[64rem] px-4 pb-16">
      <header className={`grid items-center gap-6 py-10 sm:py-14 ${loginHref ? "md:grid-cols-[minmax(0,1fr)_minmax(15rem,19rem)] md:gap-10" : ""}`}>
        <div>
          <p className="hand text-[1.25rem] text-moss">{copy.eyebrow}</p>
          <h1 className="mt-1 max-w-[24ch] text-[2rem] leading-tight sm:text-[2.75rem]">{copy.title}</h1>
          <p className="mt-4 max-w-[40rem] text-[1.0625rem] text-ink-soft">{copy.lead}</p>
          {entryHref ? <TrackedLink href={entryHref} event="host_start" props={{ signup_mode: selfRegistration ? "open" : locale === "ja" ? "ja" : "pilot" }} className={buttonClass("primary", "mt-6 max-sm:w-full")}>{entryLabel}</TrackedLink> : null}
          {selfRegistration ? <div className="mt-3 max-w-[38rem] space-y-1 text-sm text-ink-soft">
            <p>{signup.hint}</p>
            {locale === "en" ? <p>{SELF_REGISTRATION_COPY.en.language}</p> : null}
          </div> : null}
        </div>
        {loginHref ? <section aria-labelledby="registered-host-title" className="rounded-[18px] border border-line bg-sand p-5">
          <h2 id="registered-host-title" className="font-sans text-lg font-bold">{loginTitle}</h2>
          <p className="mt-2 text-sm text-ink-soft">{loginBody}</p>
          <a href={loginHref} className={buttonClass("secondary", "mt-4 w-full text-sm")}>{copy.loginLabel}</a>
        </section> : null}
      </header>

      <p className="mb-10 rounded-[16px] bg-leaf-pale px-5 py-4"><b className="block">{copy.note.title}</b><span className="text-ink-soft">{copy.note.body}</span></p>
      <HostPlans plans={plans} copy={copy} />
      <HostStepsAndQuestions copy={copy} />
      {entryHref ? <section className="mt-6 rounded-[22px] bg-leaf-pale px-6 py-8 sm:px-10">
        <h2 className="text-[1.5rem]">{copy.closing.title}</h2>
        <p className="mt-2 text-ink-soft">{copy.closing.body}</p>
        <TrackedLink href={entryHref} event="host_start" props={{ signup_mode: selfRegistration ? "open" : locale === "ja" ? "ja" : "pilot" }} className={buttonClass("primary", "mt-5 max-sm:w-full")}>{entryLabel}</TrackedLink>
      </section> : null}
    </div>
  </>;
}
