"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";
import { PROVIDER_REVIEW_STATUS } from "@/host/status";
import type { HostProviderReviewStatus } from "@/lib/host/providers";
import { HOST_LOGIN_PATH, withQuery } from "@/lib/host/routes";
import { hostBioFieldError, type HostBioDraft } from "./host-bio-form-model";
import { HOST_BIO_COUNT_LIMITS, PROFILE_LIMITS, hostImage, memberView, missingLine, publishBar, publishesOnSave, type ProviderKind } from "./host-profile-model";
import { HostLoginLink } from "./HostAppWindow";
import { useHostTranslationAvailable } from "./HostTranslationContext";
import { HostIcon, type HostIconName } from "./HostIcon";
import { HostLegacyMemberProfile } from "./HostLegacyMemberProfile";
import { HostErrorMessage } from "./HostProviderRequired";
import { PROFILE_BUTTON } from "./HostProfileDialog";
import { HostNameDialog, HostProfileConfirmDialog, HostProfileTextDialog, type TextSpec } from "./HostProfileForms";
import { HostProfilePhotoDialog } from "./HostProfilePhotoDialog";
import { HostProfilePreview } from "./HostProfilePreview";
import { PageHead, StatusPill } from "./ui";
import { useHostProfile, type Piece } from "./useHostProfile";

type Tab = "host" | "me";
type MemberField = "name" | "role" | "intro";
type Dialog =
  | { type: "host-name" | "host-kind" | "host-bio" | "host-photo" | "preview" | "unpublish" | "me-photo" }
  | { type: "me-text"; field: MemberField; then?: "me-text" | "me-photo"; thenField?: MemberField };

const GHOST = "inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 text-action-sm hover:bg-sand";
const LINK = "text-action-sm underline underline-offset-4 disabled:text-muted disabled:no-underline";

function Row({ icon, label, value, empty, onClick }: { icon: HostIconName; label: string; value: ReactNode; empty: boolean; onClick?: () => void }) {
  const inner = <>
    <HostIcon name={icon} outline className="size-6" />
    <span className="min-w-0 flex-1">
      <span className="block text-meta text-muted">{label}</span>
      <span className={`block truncate text-body ${empty ? "text-muted" : ""}`}>{value}</span>
    </span>
    {onClick ? <HostIcon name="chevronRight" outline className="size-[18px]" /> : null}
  </>;
  const box = "flex min-h-[72px] w-full items-center gap-3.5 border-b border-line py-3.5 text-left";
  return onClick ? <button type="button" aria-label={`${label}を編集`} onClick={onClick} className={`${box} hover:bg-sand/40`}>{inner}</button> : <div className={box}>{inner}</div>;
}

function Retry({ piece, retry }: { piece: Piece<unknown>; retry: () => void }) {
  if (piece.status !== "error") return null;
  return <p role="alert" className="mb-3 text-meta text-danger"><HostErrorMessage text={piece.message} />
    <button type="button" onClick={retry} className="ml-2 underline underline-offset-4">もう一度読み込む</button></p>;
}

function Picture({ url, alt, round, initial }: { url: string | null; alt: string; round: boolean; initial: string }) {
  const shape = round ? "rounded-full" : "rounded-[36px]";
  return url ? <Image src={url} alt={alt} width={200} height={200} unoptimized className={`size-[200px] object-cover ${shape}`} />
    : <span aria-hidden className={`grid size-[200px] place-items-center bg-sand text-muted ${shape}`}>
      {initial ? <span className="text-title">{initial}</span> : <HostIcon name="camera" outline className="size-10" />}
    </span>;
}

function TabImage({ url, shape, name }: { url: string | null; shape: string; name: string }) {
  return url ? <Image src={url} alt="" width={28} height={28} unoptimized className={`size-7 object-cover ${shape}`} />
    : <span aria-hidden className={`grid size-7 place-items-center bg-sand text-caption text-muted ${shape}`}>{[...name][0] ?? <HostIcon name="person" outline className="size-4" />}</span>;
}

export function HostProfileWorkspace({ providerId, name, nameEn, kind: kindProp, reviewStatus, initialBio, editable, live, mediaReadable = live }: {
  providerId: string;
  name: string;
  nameEn: string | null;
  kind: ProviderKind | null;
  reviewStatus?: HostProviderReviewStatus;
  initialBio: HostBioDraft;
  /** The host's owner: may change the host's own profile. */
  editable: boolean;
  /** The experience API is on and the viewer is a member (the editor role reads the page props only). */
  live: boolean;
  /** The experience API is on: an editor may see the host's image too. */
  mediaReadable?: boolean;
}) {
  const data = useHostProfile({ providerId, owner: editable, live, mediaReadable, hostNames: { name, nameEn }, kindProp });
  // 英訳が使えない設定のときは、紹介文の英語を自動で作らず、「英語を作り直す」も出さない。英語は自分で書く（#912）。
  const translationAvailable = useHostTranslationAvailable();
  const { kind } = data;
  const namePiece = data.name.piece;
  const bioPiece = data.bio.piece;
  const mediaPiece = data.media.piece;
  const memberPiece = data.member.piece;
  const [tabState, setTabState] = useState<Tab>("host");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const savedName = namePiece.status === "ready" ? namePiece.value : null;
  const hostName = savedName?.publicDisplayName ?? name;
  const hostNameEn = savedName ? savedName.publicDisplayNameEn : nameEn;
  const bio = bioPiece.status === "ready" ? bioPiece.value.state : null;
  const bioJa = bio ? bio.bioJa ?? "" : initialBio.bioJa;
  const bioEn = bio ? (bio.englishConfirmed ? bio.bioEn ?? "" : "") : initialBio.bioEn;
  const media = mediaPiece.status === "ready" ? mediaPiece.value : null;
  const hostPhoto = media ? hostImage(media, kind) : null;
  const memberState = memberPiece.status === "ready" ? memberPiece.value : null;
  const draft = memberState?.draft ?? null;
  const view = memberView(memberState);
  const hasMe = live && kind !== "PERSON";
  const tab: Tab = hasMe ? tabState : "host";
  const hostEditable = editable && live;
  const published = memberState?.publication ?? null;
  const memberPhotoUrl = draft?.photo && draft.photoReady ? `${data.api.member}/photo?assetId=${encodeURIComponent(draft.photo.assetId)}` : null;
  const bar = publishBar(memberState);
  const barMissing = bar.kind === "missing" || bar.kind === "updated" ? bar.missing : [];
  const savesToPage = memberState !== null && publishesOnSave(memberState);

  if (data.authLost) return <p role="alert" className="rounded-xl bg-danger-pale p-3 text-danger">権限を確認できません。もう一度ログインしてください。<HostLoginLink href={withQuery(HOST_LOGIN_PATH, { reauth: "1" })} className={`${LINK} ml-2`}>ログインし直す</HostLoginLink></p>;

  const close = () => setDialog(null);
  const hostReady = namePiece.status === "ready";
  const editMember = (field: MemberField | "photo") => {
    if (!memberState) return;
    if (field === "photo") setDialog(draft ? { type: "me-photo" } : { type: "me-text", field: "name", then: "me-photo" });
    else setDialog(draft || field === "name" ? { type: "me-text", field } : { type: "me-text", field: "name", then: "me-text", thenField: field });
  };
  const publish = async () => {
    setPublishing(true);
    setNotice(null);
    const result = await data.me.publish();
    if (result.kind === "error") setNotice(result.message);
    setPublishing(false);
  };
  const stopProxy = async () => {
    const result = await data.me.stopProxy();
    if (result.kind === "error") setNotice(result.message);
  };

  const hostBioSpec: TextSpec = {
    title: "紹介文", help: "どんな場所で、何を大切にしているか。200字くらいが目安です。", jaLabel: "日本語", multiline: true,
    jaMax: HOST_BIO_COUNT_LIMITS.ja, enMax: HOST_BIO_COUNT_LIMITS.en, english: "auto", initialJa: bioJa, initialEn: bio?.bioEn ?? bioEn,
    validate: (ja, en) => hostBioFieldError(ja, "ja") ?? (en.trim() ? hostBioFieldError(en, "en") : null),
    translate: translationAvailable ? data.host.translateBio : undefined, save: data.host.saveBio,
  };
  const memberSpec = (field: MemberField, first: boolean): TextSpec => {
    if (field === "name") {
      return {
        title: "名前", help: first ? "先に、旅行者に見せる名前を入れてください。" : "旅行者に見せる、あなたの名前です。", jaLabel: "名前", jaMax: PROFILE_LIMITS.memberName,
        english: "none", required: true, initialJa: view.name, initialEn: "",
        save: ({ ja }) => data.me.save({ field: "name", value: ja }, { englishMade: false, englishFailed: false }),
      };
    }
    const intro = field === "intro";
    return {
      title: intro ? "紹介文" : "肩書", help: intro ? "どんな人か、何が好きか。200字くらいが目安です。" : "例：コミュニティマネージャー、染め物職人",
      jaLabel: "日本語", multiline: intro, jaMax: intro ? PROFILE_LIMITS.introJa : PROFILE_LIMITS.role, enMax: intro ? PROFILE_LIMITS.introEn : PROFILE_LIMITS.role,
      english: "auto", initialJa: intro ? view.intro : view.role, initialEn: intro ? view.introEn : view.roleEn,
      translate: translationAvailable ? (ja) => data.me.translate(field, ja) : undefined,
      save: ({ ja, en, englishMade, englishFailed }) => data.me.save({ field, ja, en }, { englishMade, englishFailed }),
    };
  };

  const dialogs = (() => {
    if (!dialog) return null;
    switch (dialog.type) {
      case "host-name":
      case "host-kind": {
        if (!savedName) return null;
        return <HostNameDialog focus={dialog.type === "host-name" ? "name" : "kind"} first={savedName.version === 0}
          initial={{ ja: hostName, en: savedName.publicDisplayNameEn ?? "", kind: savedName.providerKind ?? kind }} save={data.host.saveName} onClose={close} />;
      }
      case "host-bio": return <HostProfileTextDialog spec={hostBioSpec} onClose={close} />;
      case "host-photo": {
        const person = kind === "PERSON";
        return <HostProfilePhotoDialog noun={person ? "写真" : "ロゴ"} imageUrl={hostPhoto?.previewUrl ?? null} imageAlt={hostPhoto?.altTextJa ?? ""} round={person}
          note={`掲載してよい${person ? "写真" : "画像"}だけを使ってください。選ぶとすぐに体験ページに反映されます。`}
          upload={data.host.uploadImage} remove={data.host.removeImage} onClose={close} />;
      }
      case "me-photo":
        return <HostProfilePhotoDialog noun="写真" imageUrl={memberPhotoUrl} imageAlt={draft?.photo?.alt ?? ""} round
          note={`掲載してよい写真だけを使ってください。選ぶとすぐに${savesToPage ? "体験ページに反映されます" : "保存されます"}。`}
          confirmRemove={published ? "写真を外すと、プロフィールも非公開になります。" : undefined}
          upload={data.me.uploadPhoto} remove={data.me.removePhoto} onClose={close} />;
      case "me-text": {
        const next = dialog.then;
        const after = dialog.thenField;
        return <HostProfileTextDialog key={`${dialog.field}:${next ?? ""}`} spec={memberSpec(dialog.field, Boolean(next))} onClose={close}
          onSaved={() => setDialog(next === "me-photo" ? { type: "me-photo" } : next === "me-text" && after ? { type: "me-text", field: after } : null)} />;
      }
      case "unpublish":
        return <HostProfileConfirmDialog title="非公開にしますか？" body="体験ページと「街の人」から、あなたの紹介と写真が外れます。入力した内容は残ります。" confirm="非公開にする" onConfirm={data.me.unpublish} onClose={close} />;
      case "preview": {
        const complete = view.name && view.intro && memberPhotoUrl && draft;
        return <HostProfilePreview onClose={close} showMemberNote={hasMe} memberUnpublished={hasMe && !published}
          host={{ name: hostName, nameEn: hostNameEn, kind, bioJa: bioJa || null, bioEn: bioEn || null,
            image: hostPhoto ? { url: hostPhoto.previewUrl, alt: hostPhoto.altTextJa, altEn: hostPhoto.altText } : null }}
          member={hasMe && complete ? { name: view.name, role: view.role || null, roleEn: view.roleEn || null, intro: view.intro, introEn: view.introEn || null,
            photo: { src: memberPhotoUrl, alt: draft.photo?.alt ?? "" } } : null} />;
      }
    }
  })();

  const tabs: { id: Tab; label: string; image: ReactNode }[] = [
    { id: "host", label: "ホスト", image: <TabImage url={hostPhoto?.previewUrl ?? null} shape="rounded-lg" name={hostName} /> },
    { id: "me", label: "あなた", image: <TabImage url={memberPhotoUrl} shape="rounded-full" name={view.name} /> },
  ];
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next: Tab = tab === "host" ? "me" : "host";
    setTabState(next);
    document.getElementById(`profile-tab-${next}`)?.focus();
  };

  const hostPanel = <>
    <Retry piece={namePiece} retry={data.name.reload} />
    <Retry piece={mediaPiece} retry={data.media.reload} />
    <div className="grid gap-x-12 sm:grid-cols-2">
      <Row icon="tag" label="名前" empty={false} value={<>{hostName}{hostNameEn ? <span lang="en" className="block truncate text-meta text-muted">{hostNameEn}</span> : null}</>}
        onClick={hostEditable && hostReady ? () => setDialog({ type: "host-name" }) : undefined} />
      <Row icon="shop" label="種別" empty={!kind} value={kind ? <>{kind === "BUSINESS" ? "団体・お店" : "個人"}<span className="block truncate text-meta text-muted">{kind === "BUSINESS" ? "ロゴとメンバーで紹介" : "顔写真と名前で紹介"}</span></>
        : <>まだ選んでいません<span className="block truncate text-meta text-muted">個人か団体・お店かで、体験ページでの紹介の仕方が変わります</span></>}
        onClick={hostEditable && hostReady ? () => setDialog({ type: "host-kind" }) : undefined} />
    </div>
    {!hostEditable ? <p className="mt-2 text-meta text-muted">ホストのプロフィールはオーナーが編集します。</p> : null}
    <Retry piece={bioPiece} retry={data.bio.reload} />
    <section id="host-bio" aria-labelledby="host-bio-heading" className="mt-9 scroll-mt-24">
      <h2 id="host-bio-heading" className="text-section">紹介文</h2>
      {bioJa ? <>
        <p className="mt-3 max-w-[36em] whitespace-pre-wrap break-words text-body">{bioJa}</p>
        {hostEditable ? <button type="button" disabled={bioPiece.status !== "ready"} onClick={() => setDialog({ type: "host-bio" })} className={`${LINK} mt-3 text-body`}>編集</button> : null}
      </> : hostEditable ? <button type="button" disabled={bioPiece.status !== "ready"} onClick={() => setDialog({ type: "host-bio" })}
        className="mt-3 block w-full rounded-2xl border border-dashed border-line-strong px-5 py-5 text-left text-muted hover:border-ink disabled:opacity-60">
        <span className="block text-label text-ink underline underline-offset-4">紹介文を書く</span>どんな場所で、何を大切にしているか。200字くらいが目安です。
      </button> : <p className="mt-3 text-body text-muted">未公開</p>}
    </section>
  </>;

  const mePanel = <>
    <Retry piece={memberPiece} retry={data.member.reload} />
    <div className="grid gap-x-12 sm:grid-cols-2">
      <Row icon="person" label="名前" empty={!view.name} value={view.name || "追加"} onClick={memberState ? () => editMember("name") : undefined} />
      <Row icon="bag" label="肩書" empty={!view.role} value={view.role || "追加"} onClick={memberState ? () => editMember("role") : undefined} />
    </div>
    <section aria-labelledby="me-intro-heading" className="mt-9">
      <h2 id="me-intro-heading" className="text-section">紹介文</h2>
      {view.intro ? <>
        <p className="mt-3 max-w-[36em] whitespace-pre-wrap break-words text-body">{view.intro}</p>
        <button type="button" disabled={!memberState} onClick={() => editMember("intro")} className={`${LINK} mt-3 text-body`}>編集</button>
      </> : <button type="button" disabled={!memberState} onClick={() => editMember("intro")}
        className="mt-3 block w-full rounded-2xl border border-dashed border-line-strong px-5 py-5 text-left text-muted hover:border-ink disabled:opacity-60">
        <span className="block text-label text-ink underline underline-offset-4">紹介文を書く</span>どんな人か、何が好きか。200字くらいが目安です。
      </button>}
    </section>
    {memberState?.proxyPermission ? <p className="mt-10 border-t border-line pt-4 text-meta text-muted">NIHO事務局が、あなたの代わりに編集できます。
      <button type="button" onClick={() => void stopProxy()} className={`${LINK} ml-2 text-muted`}>やめる</button></p> : null}
  </>;

  const hostSide = tab === "host";
  const pictureUrl = hostSide ? hostPhoto?.previewUrl ?? null : memberPhotoUrl;
  const pictureAlt = hostSide ? hostPhoto?.altTextJa ?? "" : draft?.photo?.alt ?? "";
  const canEditPicture = hostSide ? hostEditable && mediaPiece.status === "ready" && hostReady && Boolean(hostName) : Boolean(memberState);
  const noun = hostSide && kind !== "PERSON" ? "ロゴ" : "写真";

  return <div>
    <PageHead title="プロフィール"><button type="button" onClick={() => setDialog({ type: "preview" })} className={GHOST}><HostIcon name="eye" outline className="size-[18px]" />見え方</button></PageHead>
    {reviewStatus ? <div className="mb-3"><StatusPill status={PROVIDER_REVIEW_STATUS[reviewStatus]} /></div> : null}
    {hasMe ? <div role="tablist" aria-label="プロフィールの種類" onKeyDown={onKey} className="mb-8 flex gap-7 border-b border-line">
      {tabs.map((item) => <button key={item.id} id={`profile-tab-${item.id}`} type="button" role="tab" aria-selected={tab === item.id} aria-controls="profile-panel" tabIndex={tab === item.id ? 0 : -1}
        onClick={() => setTabState(item.id)} className="-mb-px inline-flex items-center gap-2.5 border-b-2 border-transparent px-0.5 py-3 text-label text-muted aria-selected:border-ink aria-selected:text-ink">{item.image}{item.label}</button>)}
    </div> : null}
    {notice ? <p role="alert" className="mb-4 text-meta text-danger"><HostErrorMessage text={notice} /></p> : null}
    <div id="profile-panel" role={hasMe ? "tabpanel" : undefined} aria-labelledby={hasMe ? `profile-tab-${tab}` : undefined} className={`grid gap-y-10 md:grid-cols-[200px_minmax(0,1fr)] md:items-start md:gap-x-16 ${hasMe ? "" : "mt-4"}`}>
      <div className="flex flex-col items-center gap-8 md:sticky md:top-4">
        <div className="relative">
          <Picture url={pictureUrl} alt={pictureAlt} round={hostSide ? kind === "PERSON" : true} initial={hostSide ? [...hostName][0] ?? "" : [...view.name][0] ?? ""} />
          {canEditPicture ? <button type="button" onClick={() => hostSide ? setDialog({ type: "host-photo" }) : editMember("photo")} aria-label={`${noun}を${pictureUrl ? "編集" : "追加"}`}
            className="absolute bottom-[-16px] left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-canvas px-4 text-action-sm shadow-[0_2px_12px_rgb(0_0_0/0.16)]">
            <HostIcon name="camera" outline className="size-[18px]" />{pictureUrl ? "編集" : "追加"}</button> : null}
        </div>
        {!hostSide && published ? <div className="flex flex-col items-center gap-2 text-meta">
          <span className="inline-flex items-center gap-2 text-action-sm"><span aria-hidden className={`size-2 rounded-full ${published.visible ? "bg-moss" : "bg-muted"}`} />{published.visible ? "公開中" : "いまは表示されていません"}</span>
          <button type="button" onClick={() => setDialog({ type: "unpublish" })} className={`${LINK} text-muted`}>非公開にする</button>
        </div> : null}
      </div>
      <div className="min-w-0">{hostSide ? hostPanel : mePanel}</div>
    </div>
    {live && kind === "PERSON" ? <HostLegacyMemberProfile api={data.api.member} /> : null}
    {hasMe && !hostSide && bar.kind !== "none" ? <div className="sticky bottom-0 z-10 mt-8 flex items-center justify-between gap-5 border-t border-line bg-canvas pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-sm:flex-col max-sm:items-stretch">
      <span className="text-label">{bar.kind === "updated" ? bar.by === "ADMIN" ? "NIHO事務局が内容を更新しました" : "公開していない変更があります" : bar.kind === "ready" ? "公開の準備ができました" : "まだ公開されていません"}
        <small className="mt-0.5 block text-meta text-muted">{barMissing.length ? missingLine(barMissing) : bar.kind === "updated" ? "見え方を確認して公開してください。" : "名前・写真・紹介文が体験ページに出ます。"}</small></span>
      <button type="button" disabled={barMissing.length > 0 || publishing} onClick={() => void publish()} className={PROFILE_BUTTON}>{publishing ? "公開しています…" : "公開する"}</button>
    </div> : null}
    {dialogs}
    <div role="status" className={data.toast ? "fixed inset-x-4 bottom-24 z-30 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-2 rounded-xl bg-ink px-4 py-3 text-meta text-white shadow-lg md:bottom-8" : "sr-only"}>
      {data.toast ? <><HostIcon name="check" outline className="size-4" />{data.toast}</> : null}
    </div>
  </div>;
}

