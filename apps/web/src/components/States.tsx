"use client";
import { ButtonLink, buttonClass } from "./ui";
import { LocalizedLink } from "./LocalizedLink";
import { useSiteCopy, useSiteLocale } from "./SiteLocale";

/**
 * A page that could not be read (#886). Both languages use this one part: what happened, a way to try again, the help page, and a word for someone who
 * already paid (the default message says to use the confirmation email). `onRetry` is for an error boundary; a server-rendered page passes `retryHref`
 * (its own address) instead, since a function cannot cross from a server page to this client part.
 */
export function ErrorState({ title, message, onRetry, retryHref }: { title?: string; message?: string; onRetry?: () => void; retryHref?: string }) {
  const copy = useSiteCopy();
  const { locale } = useSiteLocale();
  const heading = title ?? (locale === "ja" ? "このページを読み込めませんでした" : "We couldn't load this page");
  const retry = onRetry || retryHref;
  return <div role="alert" className="container-page max-w-2xl py-16 text-center"><p className="eyebrow">{copy.text("error.pageTitle")}</p><h1 className="mt-2 text-title text-balance [word-break:auto-phrase]">{heading}</h1><p className="mt-4 text-muted text-pretty [word-break:auto-phrase]">{message ?? copy.text("error.pageBody")}</p><div className="mt-8 flex flex-wrap justify-center gap-3">{onRetry ? <button type="button" onClick={onRetry} className={buttonClass("primary")}>{copy.text("common.tryAgain")}</button> : retryHref ? <a href={retryHref} className={buttonClass("primary")}>{copy.text("common.tryAgain")}</a> : null}<LocalizedLink href="/experiences" className={buttonClass(retry ? "secondary" : "primary")}>{copy.text("catalogue.showAll")}</LocalizedLink></div><p className="mt-3"><LocalizedLink href="/help" className="inline-flex min-h-11 items-center text-moss underline text-action">{copy.text("help.title")}</LocalizedLink></p></div>;
}

/**
 * A page or an experience that is not there (#886): the same part in English and Japanese, so a Japanese reader never lands on a bare page.
 * `experience` is for an experience that is no longer listed (nothing was booked); `page` is for any other address.
 */
export function NotFoundState({ kind = "page" }: { kind?: "page" | "experience" }) {
  const copy = useSiteCopy();
  const { locale } = useSiteLocale();
  const ja = locale === "ja";
  const experience = kind === "experience";
  const eyebrow = experience ? (ja ? "掲載していません" : "Not listed") : copy.text("error.notFoundTitle");
  const heading = experience ? (ja ? "この体験は利用できません" : "This experience isn't available") : copy.text("error.notFoundHeading");
  const body = experience
    ? (ja ? "終了したか、掲載をやめた可能性があります。予約は何も行われていません。" : "It may have ended or is no longer listed. Nothing has been booked.")
    : copy.text("error.notFoundBody");
  return <div className="container-page max-w-2xl py-20 text-center">
    <p className="eyebrow">{eyebrow}</p>
    <h1 className="mt-2 text-display text-balance [word-break:auto-phrase]">{heading}</h1>
    <p className="mt-4 text-muted text-pretty [word-break:auto-phrase]">{body}</p>
    <div className="mt-8 flex justify-center"><ButtonLink href="/experiences">{ja ? copy.text("catalogue.showAll") : "See all experiences"}</ButtonLink></div>
  </div>;
}

export function StagingUnavailableState() {
  const { locale } = useSiteLocale();
  const japanese = locale === "ja";
  return <div role="alert" className="container-page max-w-2xl py-16 text-center">
    <p className="eyebrow">{japanese ? "体験" : "Experiences"}</p>
    <h1 className="mt-2 text-title">{japanese ? "体験一覧を表示できません" : "The experience list is temporarily unavailable"}</h1>
    <p className="mt-4 text-muted">{japanese ? "stg環境が休止中の可能性があります。stgを起動してから、このページを再読み込みしてください。" : "The staging environment may be asleep. Wake it, then reload this page."}</p>
    <div className="mt-8 flex justify-center"><button type="button" onClick={() => window.location.reload()} className={buttonClass("primary")}>{japanese ? "ページを再読み込み" : "Reload page"}</button></div>
  </div>;
}

export function EmptyResults({ clearHref, searchActive = false }: { clearHref: string | null; searchActive?: boolean }) {
  const copy = useSiteCopy();
  const { locale } = useSiteLocale();
  const title = copy.text(searchActive ? "catalogue.emptySearch" : clearHref ? "catalogue.emptyFilters" : "catalogue.empty");
  const message = copy.text(searchActive ? "catalogue.emptySearchBody" : "catalogue.emptyBody");
  const clearLabel = searchActive && locale === "en" ? "Clear search" : copy.text("catalogue.clearFilters");
  return <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface px-6 py-12 text-center"><h2 className="text-section">{title}</h2><p className="mx-auto mt-3 max-w-md text-muted">{message}</p>{clearHref ? <div className="mt-6 flex justify-center"><ButtonLink href={clearHref}>{clearLabel}</ButtonLink></div> : null}</div>;
}
