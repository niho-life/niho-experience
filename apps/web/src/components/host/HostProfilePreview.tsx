"use client";

import { useState } from "react";
import { HostAboutSection, type HostAboutPerson } from "@/components/HostAboutSection";
import { HostProfileDialog } from "./HostProfileDialog";
import type { ProviderKind } from "./host-profile-model";

export type PreviewHost = {
  name: string;
  nameEn: string | null;
  kind: ProviderKind | null;
  image: { url: string; alt: string; altEn: string } | null;
  bioJa: string | null;
  bioEn: string | null;
};
export type PreviewMember = { name: string; role: string | null; roleEn: string | null; intro: string; introEn: string | null; photo: { src: string; alt: string } };

/** 見え方: the host block of the experience page, the same component the page draws, from what is saved. */
export function HostProfilePreview({ host, member, showMemberNote, memberUnpublished, onClose }: {
  host: PreviewHost;
  member: PreviewMember | null;
  showMemberNote: boolean;
  /** The member's own profile is not published yet. */
  memberUnpublished: boolean;
  onClose: () => void;
}) {
  const [locale, setLocale] = useState<"ja" | "en">("ja");
  const en = locale === "en";
  const people: HostAboutPerson[] = member && (!en || member.introEn)
    ? [{ name: member.name, role: en ? member.roleEn : member.role, intro: en ? member.introEn : member.intro, photo: { src: member.photo.src, alt: en ? member.name : member.photo.alt, credit: null } }]
    : [];
  return <HostProfileDialog title="見え方" onClose={onClose}>
    <div role="group" aria-label="見え方の言語" className="mt-3 inline-flex gap-0.5 rounded-full bg-sand p-0.5">
      {(["ja", "en"] as const).map((value) => <button key={value} type="button" aria-pressed={locale === value} onClick={() => setLocale(value)}
        className="rounded-full px-4 py-1.5 text-action-sm aria-pressed:bg-canvas aria-pressed:shadow-sm">{value === "ja" ? "日本語" : "英語"}</button>)}
    </div>
    <div lang={locale} className="mt-4 border-t border-line">
      <HostAboutSection id="profile-preview-host" className="pt-5" locale={locale} kind={host.kind}
        providerName={en ? host.nameEn?.trim() || host.name : host.name}
        image={host.image ? { url: host.image.url, alt: en ? host.image.altEn : host.image.alt } : null}
        bio={en ? host.bioEn : host.bioJa} people={people} />
    </div>
    {showMemberNote ? <p className="mt-4 text-caption text-muted">{memberUnpublished ? "あなたの紹介は、公開すると出ます。" : ""}どのメンバーを出すかは、体験の編集で3人まで選べます。</p> : null}
  </HostProfileDialog>;
}
