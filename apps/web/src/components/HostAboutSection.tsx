import Link from "next/link";
import type { ReactNode } from "react";
import { Photo } from "@/components/Photo";
import { initialOf } from "@/lib/card-model";

/**
 * The host block of an experience page ("ホストについて" / "About your host"): the host's image, name and bio, then the team.
 * The public page and the host console's 見え方 (#835) both draw it, so the preview is the page. No server-only imports.
 */

/** The host's initial where there is no logo or photo (#691). Decorative: the name is always written next to it. */
export function HostMonogram({ name, className }: { name: string; className: string }) {
  return <span aria-hidden className={`grid shrink-0 place-items-center bg-leaf-pale text-moss ${className} text-body`}>{initialOf(name)}</span>;
}

export function HostBioText({ text, locale }: { text: string; locale: "en" | "ja" }) {
  const characters = [...text];
  if (characters.length <= 300) return <p className="mt-3 whitespace-pre-line break-words text-muted">{text}</p>;
  return <div className="mt-3 text-muted">
    <p className="whitespace-pre-line break-words">{characters.slice(0, 300).join("")}</p>
    <details className="mt-2">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-moss underline underline-offset-4 text-body">{locale === "ja" ? "続きを読む" : "Read more"}</summary>
      <p className="mt-2 whitespace-pre-line break-words">{characters.slice(300).join("")}</p>
    </details>
  </div>;
}

export type HostAboutPerson = {
  readonly name: string;
  readonly slug?: string | null;
  readonly role: string | null;
  readonly intro: string | null;
  readonly photo: { readonly src: string; readonly alt: string; readonly credit: string | null };
};

export function HostAboutSection({
  locale, kind, providerName, image, bio, areaLabel = null, people, peopleLinks = false, id = "host", className = "scroll-mt-24 border-b border-line py-8 lg:py-10", children,
}: {
  locale: "en" | "ja";
  kind: "PERSON" | "BUSINESS" | null;
  providerName: string | null;
  /** The host's one image (`providerImageFor`), already localized. */
  image: { readonly url: string; readonly alt: string } | null;
  bio: string | null;
  /** The experience's area, shown under a business's name. */
  areaLabel?: string | null;
  people: readonly HostAboutPerson[];
  peopleLinks?: boolean;
  id?: string;
  className?: string;
  /** After the team (the seller line on the public page). */
  children?: ReactNode;
}) {
  const ja = locale === "ja";
  const isPerson = kind === "PERSON";
  const isBusiness = kind === "BUSINESS";
  const hostNameLabel = providerName ?? (ja ? "ホスト名は未掲載です" : "Host name is unpublished");
  return <section id={id} aria-labelledby={`${id}-heading`} className={className}>
    <h2 id={`${id}-heading`} className="text-section">{ja ? "ホストについて" : "About your host"}</h2>
    {!isPerson ? <>
      <div className="mt-4 flex items-start gap-4">
        {image ? <Photo image={image} alt={image.alt} aspect="" rounded="rounded-2xl" className="size-20 shrink-0" sizes="80px" />
          : providerName ? <HostMonogram name={providerName} className="size-20 rounded-2xl text-title" /> : null}
        <div className="min-w-0"><p className="text-body">{hostNameLabel}</p>{areaLabel ? <p className="mt-1 text-muted text-meta">{areaLabel}</p> : null}</div>
      </div>
      {bio ? <HostBioText text={bio} locale={locale} /> : null}
    </> : <div className="mt-4 flex items-start gap-4">
      {image
        ? <Photo image={image} alt={image.alt} aspect="" rounded="rounded-full" className="size-20 shrink-0" sizes="80px" />
        : providerName ? <HostMonogram name={providerName} className="size-20 rounded-full text-title" /> : null}
      <div className="min-w-0">
        <p className="text-body">{hostNameLabel}</p>
        {bio ? <HostBioText text={bio} locale={locale} /> : null}
      </div>
    </div>}
    {people.length ? <div className="mt-6 border-t border-line pt-5">
      <h3 className="text-heading font-strong">{ja ? "メンバー" : "Team"}</h3>
      <ul className="mt-6 grid gap-5">
        {people.slice(0, 3).map((entry, index) => {
          const href = peopleLinks && entry.slug ? "/ja/people/" + encodeURIComponent(entry.slug) : null;
          const photo = <Photo image={{ url: entry.photo.src, alt: entry.photo.alt }} alt={entry.photo.alt} aspect="" rounded="rounded-full" className="size-16 shrink-0" sizes="64px" />;
          return <li key={entry.name + "/" + index} className="flex min-w-0 items-start gap-4">
            {href ? <Link href={href} aria-label={entry.name + "さんのページ"} className="shrink-0">{photo}</Link> : photo}
            <div className="min-w-0">
              <p className="text-body">{entry.name}{entry.role ? <span className="ml-2 text-muted text-caption">{entry.role}</span> : null}</p>
              {entry.intro ? <p className="mt-2 whitespace-pre-line break-words text-muted">{entry.intro}</p> : null}
              {entry.photo.credit ? <p className="mt-1 text-muted text-caption">{entry.photo.credit}</p> : null}
              {href ? <Link href={href} className="mt-1 inline-flex min-h-11 items-center text-moss underline underline-offset-4 text-action-sm">{entry.name}さんのページ</Link> : null}
            </div>
          </li>;
        })}
      </ul>
      {isBusiness ? <p className="mt-4 text-muted text-meta">{ja ? "当日の担当は、日によって変わることがあります。" : "The person leading your experience may vary by date."}</p> : null}
    </div> : null}
    {children}
  </section>;
}
