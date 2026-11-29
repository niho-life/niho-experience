"use client";

import Image from "next/image";
import { useState } from "react";
import { PROVIDER_REVIEW_STATUS } from "@/host/status";
import type { HostProviderReviewStatus } from "@/lib/host/providers";
import { FieldRow, FieldSection } from "./fields";
import { HostBioForm } from "./HostBioForm";
import { HostPublicNameForm } from "./HostPublicNameForm";
import { MemberProfileEditor, type MemberProfilePreview } from "./MemberProfileEditor";
import type { HostBioDraft } from "./host-bio-form-model";
import { InitialAvatar, StatusPill } from "./ui";

type MemberSummary = { name: string | null; visible: boolean };

export function HostProfileWorkspace({ providerId, name, nameEn, kind, reviewStatus, initialBio, editable, live, summaries }: {
  providerId: string;
  name: string;
  nameEn: string | null;
  kind: "PERSON" | "BUSINESS" | null;
  reviewStatus?: HostProviderReviewStatus;
  initialBio: HostBioDraft;
  editable: boolean;
  live: boolean;
  summaries: readonly MemberSummary[] | null;
}) {
  const [draft, setDraft] = useState(initialBio);
  const [ownProfile, setOwnProfile] = useState<MemberProfilePreview | null>(null);
  const hasMemberProfiles = live && kind !== "PERSON";
  const memberProfileApi = `/host/api/member-profiles/${encodeURIComponent(providerId)}`;
  const [locale, setLocale] = useState<"ja" | "en">("ja");
  const previewName = locale === "en" ? nameEn ?? name : name;
  const previewBio = locale === "en" ? draft.bioEn : draft.bioJa;
  const visibleMembers = summaries?.filter((member) => member.visible && member.name).slice(0, ownProfile ? 2 : 3) ?? [];

  return <div className="space-y-5 md:space-y-6">
    <FieldSection title="見え方" plain>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <p className="text-xs font-bold text-muted">体験ページの「ホスト」の欄</p>
        <div role="group" aria-label="見え方の言語" className="flex gap-1 rounded-full bg-sand p-0.5">
          {(["ja", "en"] as const).map((language) => <button key={language} type="button" onClick={() => setLocale(language)}
            aria-pressed={locale === language} className="rounded-full px-3 py-1.5 text-xs font-bold aria-pressed:bg-canvas aria-pressed:shadow-sm">
            {language === "ja" ? "日本語" : "英語"}
          </button>)}
        </div>
      </div>
      <div className="border-y border-line bg-sand px-4 py-4 md:px-5" aria-label="体験ページでの見え方">
        <p className="mb-3 text-sm font-extrabold" lang={locale}>{locale === "en" ? "Host" : "ホスト"}</p>
        <div className="flex items-start gap-3">
          <InitialAvatar name={previewName} />
          <div className="min-w-0 space-y-1 break-words">
            <p className="font-extrabold">{previewName}</p>
            {previewBio ? <p className="whitespace-pre-wrap text-sm" lang={locale}>{previewBio}</p> : null}
          </div>
        </div>
        {hasMemberProfiles && locale === "ja" && (ownProfile || visibleMembers.length) ? <ul className="mt-4 flex flex-wrap gap-4 border-t border-line pt-4">
          {ownProfile ? <li className="flex min-w-0 items-center gap-2">
            {ownProfile.photoUrl ? <Image src={ownProfile.photoUrl} alt={ownProfile.photoAlt} width={36} height={36} unoptimized className="size-9 rounded-full object-cover" /> : <InitialAvatar name={ownProfile.name} />}
            <span className="min-w-0 break-words text-sm"><strong>{ownProfile.name}</strong>{ownProfile.role ? <small className="block text-muted">{ownProfile.role}</small> : null}</span>
          </li> : null}
          {visibleMembers.map((member, index) => <li key={index} className="flex min-w-0 items-center gap-2">
            <InitialAvatar name={member.name ?? ""} /><strong className="break-words text-sm">{member.name}</strong>
          </li>)}
        </ul> : null}
      </div>
      {hasMemberProfiles ? <p className="mt-2 text-xs text-muted">公開前の入力も表示します。実際に載せるメンバーは体験の編集で3人まで選べます。</p> : null}
    </FieldSection>

    <FieldSection title="ホストのプロフィール" status={reviewStatus ? PROVIDER_REVIEW_STATUS[reviewStatus] : null} plain>
      <p className="mb-3 text-sm text-ink-soft">{kind === "PERSON" ? "個人ホストでは、ホストと本人が同じなので、このプロフィールもあなた自身のものです。" : "ホストのプロフィールはオーナーが編集します。"}</p>
      {live && editable ? <HostPublicNameForm providerId={providerId} /> : <>
        <FieldRow label="掲載名" labelId="profile-display-name"><p className="break-words">{name}</p></FieldRow>
        {nameEn ? <FieldRow label="掲載名（英語）" labelId="profile-display-name-en"><p lang="en" className="break-words">{nameEn}</p></FieldRow> : null}
        <FieldRow label="種別" labelId="profile-kind"><p>{kind === "BUSINESS" ? "会社・お店・団体" : kind === "PERSON" ? "個人" : "未設定"}</p></FieldRow>
      </>}
      {live && editable ? <HostBioForm providerId={providerId} onPreview={setDraft} /> : <>
        <FieldRow label="紹介文" labelId="profile-bio-ja"><p className="whitespace-pre-wrap break-words">{initialBio.bioJa || "未公開"}</p></FieldRow>
        <FieldRow label="紹介文（英語）" labelId="profile-bio-en"><p lang={initialBio.bioEn ? "en" : "ja"} className="whitespace-pre-wrap break-words">{initialBio.bioEn || "未公開"}</p></FieldRow>
      </>}
    </FieldSection>

    {hasMemberProfiles ? <>
      <FieldSection title="あなたのプロフィール" plain>
        <p className="mb-3 text-sm text-ink-soft">{name} のメンバーとして表示する、あなたのプロフィールです。あなただけが編集できます。</p>
        <MemberProfileEditor api={memberProfileApi} onPreview={setOwnProfile} />
      </FieldSection>
      <FieldSection title="ほかのメンバー" plain>
        {summaries === null ? <p role="status" className="text-sm text-ink-soft">メンバーの公開状態を読み込めませんでした。</p>
          : summaries.length ? <ul className="divide-y divide-line border-y border-line">
            {summaries.map((member, index) => <li key={index} className="flex items-center justify-between gap-3 py-3">
              <strong className="min-w-0 break-words">{member.name ?? "名前未設定"}</strong>
              <StatusPill status={member.visible ? { label: "公開中", tone: "ok" } : { label: "未公開", tone: "draft" }} />
            </li>)}
          </ul> : <p className="text-sm text-muted">ほかのメンバーはいません。</p>}
      </FieldSection>
    </> : live && kind === "PERSON" ? <MemberProfileEditor api={memberProfileApi} legacyActionsOnly /> : null}
  </div>;
}
