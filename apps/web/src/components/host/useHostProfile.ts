"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MemberProfileState } from "@niho-experience/experience-store";
import { PROVIDER_REQUIRED_MESSAGE } from "@/lib/host/api-path";
import { useHostTranslationAvailable } from "./HostTranslationContext";
import { hostBioSaveBody, parseHostBioLoad, parseHostBioState, savedMatchesDraft, type HostBioState } from "./host-bio-form-model";
import {
  jsonInit, mutate, profileApi, readResource, translate, type Mutation, type Read, type SaveResult, type Translation,
} from "./host-profile-api";
import {
  MAX_IMAGE_BYTES, NO_MEDIA, base64UrlUtf8, englishToMake, hostImageAlt, memberEnglishBody, memberMatches, memberRemovePhotoBody, memberSaveBody, missingEnglish,
  normalizeProfileText, otherPlacementAssets, parseMediaCollection, parseMemberState, parsePublicName, placementFor, publicNameBody, publicNameMatches, publicNameRefusal, type PublicNameRefusal,
  publishesOnSave, renamedMediaBody, savedToast,
  type MediaCollection, type MemberEdit, type ProviderKind, type PublicNameState,
} from "./host-profile-model";

/** One piece of the screen, loaded on its own so one failure does not stop the others. */
export type Piece<T> = { status: "idle" } | { status: "loading" } | { status: "ready"; value: T } | { status: "error"; message: string };

const READ_FAILED = "読み込めませんでした。";
const CONFLICT = "別の画面で内容が変わりました。最新の内容を確認してから、もう一度保存してください。";
const NOT_SAVED = "保存できませんでした。もう一度保存してください。";
const UNKNOWN = "通信が切れて、保存できたか確認できませんでした。";
const NOT_LOADED = "まだ読み込めていません。";
const bodyOf = (body: unknown) => (typeof body === "object" && body !== null ? body as Record<string, unknown> : null);
const hostBioFrom = (body: unknown): HostBioState | null => parseHostBioState(bodyOf(body)?.hostBio);

type HostBioPiece = { state: HostBioState; consentVersion: string };

function usePiece<T>(enabled: boolean, load: (signal: AbortSignal) => Promise<Read<T>>, fallback: T | null, onAuth: () => void) {
  const [piece, setPiece] = useState<Piece<T>>({ status: enabled ? "loading" : "idle" });
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ load, fallback, onAuth });
  useEffect(() => { latest.current = { load, fallback, onAuth }; });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    latest.current.load(controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.kind === "ok") setPiece({ status: "ready", value: result.value });
      else if (latest.current.fallback !== null) setPiece({ status: "ready", value: latest.current.fallback });
      else if (result.kind === "auth") latest.current.onAuth();
      else setPiece({ status: "error", message: result.kind === "provider-required" ? PROVIDER_REQUIRED_MESSAGE : READ_FAILED });
    }, () => undefined);
    return () => controller.abort();
  }, [enabled, attempt]);
  const adopt = useCallback((value: T) => setPiece({ status: "ready", value }), []);
  const reload = useCallback(() => { setPiece({ status: "loading" }); setAttempt((count) => count + 1); }, []);
  return { piece, adopt, reload };
}

/**
 * The screen's data and every change to it (#835). Each change returns a SaveResult: "could not tell" is settled by a GET,
 * never by sending the PUT again.
 */
export function useHostProfile({ providerId, owner, live, mediaReadable, hostNames, kindProp }: {
  providerId: string;
  owner: boolean;
  live: boolean;
  /** The host's image can be read (an editor too, who reads nothing else here). */
  mediaReadable: boolean;
  /** The name the pages show now: what the image is called while the host has saved no name of its own. */
  hostNames: { name: string; nameEn: string | null };
  kindProp: ProviderKind | null;
}) {
  const api = profileApi(providerId);
  const router = useRouter();
  const translationAvailable = useHostTranslationAvailable();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [authLost, setAuthLost] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const lost = useCallback(() => setAuthLost(true), []);

  const name = usePiece<PublicNameState>(live && owner, (signal) => readResource(api.publicName, parsePublicName, signal), null, lost);
  const bio = usePiece<HostBioPiece>(live && owner, (signal) => readResource(api.bio, parseHostBioLoad, signal).then((read) => read.kind === "ok" ? { kind: "ok" as const, value: { state: read.value.hostBio, consentVersion: read.value.consentVersion } } : read), null, lost);
  // Someone who cannot edit the host image may not be allowed to read the list: no image then, not an error.
  const media = usePiece<MediaCollection>(mediaReadable, (signal) => readResource(api.media, parseMediaCollection, signal), owner ? null : NO_MEDIA, lost);
  const stateOf = <T,>(piece: Piece<T>): T | null => piece.status === "ready" ? piece.value : null;
  // The saved kind decides whether there is a "あなた" profile at all: a personal host is the member.
  const kind: ProviderKind | null = stateOf(name.piece)?.providerKind ?? kindProp;
  const member = usePiece<MemberProfileState>(live && kind !== "PERSON", (signal) => readResource(api.member, parseMemberState, signal), null, lost);
  const latest = useRef({ name: stateOf(name.piece), bio: stateOf(bio.piece), media: stateOf(media.piece), member: stateOf(member.piece), kind });
  useEffect(() => { latest.current = { name: stateOf(name.piece), bio: stateOf(bio.piece), media: stateOf(media.piece), member: stateOf(member.piece), kind }; });
  const adoptMember = (value: MemberProfileState) => {
    latest.current.member = value;
    member.adopt(value);
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  /** Send a change; settle an unknown result with a GET; update the screen with what the server holds. */
  async function commit<T>(o: {
    run: () => Promise<Mutation<T>>;
    reread: () => Promise<Read<T>>;
    matches: (value: T) => boolean;
    adopt: (value: T) => void;
    toast: string | null;
    rejected?: (status: number, detail: { reason?: string; field?: string }) => string | PublicNameRefusal;
  }): Promise<SaveResult> {
    const verify = async (): Promise<SaveResult> => {
      const read = await o.reread();
      if (!alive.current) return { kind: "saved" };
      if (read.kind === "auth") { lost(); return { kind: "auth" }; }
      if (read.kind !== "ok") return { kind: "error", message: UNKNOWN, recheck: verify };
      o.adopt(read.value);
      return o.matches(read.value) ? done() : { kind: "error", message: NOT_SAVED };
    };
    const done = (): SaveResult => { if (o.toast && alive.current) setToast(o.toast); return { kind: "saved" }; };
    const result = await o.run();
    if (!alive.current) return { kind: "saved" };
    switch (result.kind) {
      case "ok": o.adopt(result.value); return done();
      case "auth": lost(); return { kind: "auth" };
      case "provider-required": return { kind: "error", message: PROVIDER_REQUIRED_MESSAGE };
      case "conflict": {
        const read = await o.reread();
        if (read.kind === "ok" && alive.current) o.adopt(read.value);
        return { kind: "error", message: CONFLICT };
      }
      case "rejected": {
        const text = o.rejected?.(result.status, result) ?? "入力内容を確認してください。";
        return typeof text === "string" ? { kind: "error", message: text } : { kind: "error", ...text };
      }
      case "unknown": return verify();
    }
  }

  /* ----- ホスト ----- */

  const namesOf = (state: PublicNameState | null) => state?.publicDisplayName
    ? { name: state.publicDisplayName, nameEn: state.publicDisplayNameEn } : hostNames;

  /** The image's read-aloud text follows the name. The name is saved already, so a failure here changes nothing for the host. */
  const renameImages = async (before: { name: string; nameEn: string | null }, after: { name: string; nameEn: string | null }) => {
    const collection = latest.current.media;
    const body = collection ? renamedMediaBody(collection, before, after) : null;
    if (!body) return;
    const result = await mutate(api.media, jsonInit("PUT", body), parseMediaCollection);
    if (result.kind === "ok" && alive.current) media.adopt(result.value);
  };

  const saveHostName = async (input: { ja: string; en: string; kind: ProviderKind | null }): Promise<SaveResult> => {
    const state = latest.current.name;
    if (!state) return { kind: "error", message: NOT_LOADED };
    const result = await commit({
      run: () => mutate(api.publicName, jsonInit("PUT", publicNameBody(state, input)), parsePublicName),
      reread: () => readResource(api.publicName, parsePublicName),
      matches: (value) => publicNameMatches(value, input),
      adopt: (value) => { name.adopt(value); router.refresh(); },
      toast: savedToast({ live: true, englishMade: false, englishFailed: false }),
      // The server says which rule refused the name and which of the two (#911): a name with a reserved word is said so, with the way to ask NIHO.
      rejected: (_status, detail) => publicNameRefusal(detail),
    });
    if (result.kind === "saved") void renameImages(namesOf(state), { name: input.ja.trim(), nameEn: input.en.trim() || null });
    return result;
  };

  const saveHostBio = (input: { ja: string; en: string; englishMade: boolean; englishFailed: boolean }): Promise<SaveResult> | SaveResult => {
    const loaded = latest.current.bio;
    if (!loaded) return { kind: "error", message: NOT_LOADED };
    const adopt = (state: HostBioState) => { bio.adopt({ state, consentVersion: loaded.consentVersion }); router.refresh(); };
    const reread = () => readResource(api.bio, (body) => parseHostBioLoad(body)?.hostBio ?? null);
    if (!normalizeProfileText(input.ja)) {
      // Saving an empty Japanese text withdraws the bio. Nothing was published when there is no version yet.
      if (loaded.state.version === 0) return { kind: "saved" };
      return commit({
        run: () => mutate(api.bio, jsonInit("DELETE", { expectedVersion: loaded.state.version }), hostBioFrom),
        reread, matches: (state) => state.version === 0, adopt, toast: "紹介文を消しました",
      });
    }
    const draft = { bioJa: input.ja, bioEn: input.en };
    return commit({
      run: () => mutate(api.bio, jsonInit("PUT", hostBioSaveBody(draft, loaded.state, loaded.consentVersion)), hostBioFrom),
      reread, matches: (state) => savedMatchesDraft(state, draft), adopt,
      toast: savedToast({ live: true, englishMade: input.englishMade, englishFailed: input.englishFailed }),
      rejected: () => "紹介文を保存できませんでした。文字数と入力内容を確認してください。",
    });
  };

  const checked = async (pending: Promise<Translation>): Promise<Translation> => {
    const result = await pending;
    if (result.kind === "auth") lost();
    return result;
  };

  const translateHostBio = (ja: string): Promise<Translation> => checked(translate(api.bioTranslation, { bioJa: ja }, (value) => {
    const text = bodyOf(value)?.bioEn;
    return typeof text === "string" && text.trim() ? text : null;
  }));

  const uploadHostImage = async (file: File): Promise<SaveResult> => {
    const collection = latest.current.media;
    const nameState = latest.current.name;
    if (!collection || !nameState) return { kind: "error", message: NOT_LOADED };
    if (file.size > MAX_IMAGE_BYTES) return { kind: "error", message: "10MB までの写真を選んでください。" };
    const placement = placementFor(latest.current.kind);
    const names = namesOf(nameState);
    const alt = hostImageAlt(placement, names.name, names.nameEn);
    let current = collection;
    const result = await commit<MediaCollection>({
      run: () => mutate(api.mediaUpload, {
        method: "POST", body: file,
        headers: {
          "content-type": file.type,
          "x-experience-photo-rights-confirmed": "true",
          "x-experience-photo-alt-text-utf8-base64url": base64UrlUtf8(alt.altText),
          "x-experience-photo-alt-text-ja-utf8-base64url": base64UrlUtf8(alt.altTextJa),
          "x-experience-media-placement": placement,
          "x-experience-provider-media-version": String(collection.version),
        },
      }, parseMediaCollection),
      reread: () => readResource(api.media, parseMediaCollection),
      matches: (value) => value.version !== collection.version,
      adopt: (value) => { current = value; media.adopt(value); },
      toast: null,
      rejected: (status) => status === 415 ? "JPEG または PNG の写真を選んでください。" : status === 413 ? "10MB までの写真を選んでください。" : "写真を保存できませんでした。別の写真を選んでください。",
    });
    if (result.kind !== "saved" || !alive.current) return result;
    // One image: the other placement's image goes, so the page never shows two.
    for (const asset of otherPlacementAssets(current, placement)) {
      const removed = await mutate(api.mediaAsset(asset.id), jsonInit("DELETE", { version: current.version }), parseMediaCollection);
      if (removed.kind !== "ok") break;
      current = removed.value;
      media.adopt(current);
    }
    if (alive.current) setToast(savedToast({ live: true, englishMade: false, englishFailed: false }));
    return result;
  };

  const removeHostImage = async (): Promise<SaveResult> => {
    let current = latest.current.media;
    if (!current) return { kind: "error", message: NOT_LOADED };
    for (const asset of [...current.assets]) {
      const version = current.version;
      const result = await commit<MediaCollection>({
        run: () => mutate(api.mediaAsset(asset.id), jsonInit("DELETE", { version }), parseMediaCollection),
        reread: () => readResource(api.media, parseMediaCollection),
        matches: (value) => !value.assets.some((item) => item.id === asset.id),
        adopt: (value) => { current = value; media.adopt(value); },
        toast: null,
      });
      if (result.kind !== "saved") return result;
    }
    if (alive.current) setToast("削除しました");
    return { kind: "saved" };
  };

  /* ----- あなた ----- */

  const memberPost = (body: unknown, o: { matches: (state: MemberProfileState) => boolean; toast: string | null; rejected?: (status: number) => string }) =>
    commit<MemberProfileState>({
      run: () => mutate(api.member, jsonInit("POST", body), parseMemberState),
      reread: () => readResource(api.member, parseMemberState),
      adopt: adoptMember, ...o,
    });

  const saveMember = (edit: MemberEdit, extras: { englishMade: boolean; englishFailed: boolean }): Promise<SaveResult> | SaveResult => {
    const state = latest.current.member;
    if (!state) return { kind: "error", message: NOT_LOADED };
    const published = publishesOnSave(state);
    if (published && edit.field === "intro" && !normalizeProfileText(edit.ja)) return { kind: "error", message: "公開中は紹介文を空にできません。" };
    return commit({
      run: () => mutate(api.member, jsonInit("PUT", memberSaveBody(state.draft, edit, published)), parseMemberState),
      reread: () => readResource(api.member, parseMemberState),
      matches: (value) => memberMatches(value, edit), adopt: adoptMember,
      toast: savedToast({ live: published, ...extras }),
      rejected: () => "入力内容を確認してください。",
    });
  };

  const translateMember = (field: "role" | "intro", ja: string): Promise<Translation> =>
    checked(translate(api.member, { action: "translation", ja: { role: field === "role" ? ja : null, area: null, quote: null, intro: field === "intro" ? ja : null } }, (value) => {
      const text = (bodyOf(bodyOf(value)?.en) ?? {})[field];
      return typeof text === "string" && text.trim() ? text : null;
    }));

  const uploadMemberPhoto = (file: File): Promise<SaveResult> | SaveResult => {
    const state = latest.current.member;
    const draft = state?.draft;
    if (!state || !draft) return { kind: "error", message: NOT_LOADED };
    if (file.size > MAX_IMAGE_BYTES) return { kind: "error", message: "10MB までの写真を選んでください。" };
    const published = publishesOnSave(state);
    return commit({
      run: () => mutate(`${api.member}/photo`, {
        method: "POST", body: file,
        headers: {
          "content-type": file.type,
          "x-experience-photo-rights-confirmed": "true",
          "x-experience-profile-version": String(draft.version),
          ...(published ? { "x-experience-profile-publish": "true" } : {}),
        },
      }, parseMemberState),
      reread: () => readResource(api.member, parseMemberState),
      matches: (value) => value.draft?.photo?.assetId !== draft.photo?.assetId && Boolean(value.draft?.photo),
      adopt: adoptMember,
      toast: published ? "保存しました。体験ページに反映されました" : "写真を追加しました",
      rejected: (status) => status === 415 ? "JPEG または PNG の写真を選んでください。" : status === 413 ? "10MB までの写真を選んでください。" : "写真を保存できませんでした。別の写真を選んでください。",
    });
  };

  const withdrawMember = (toastText: string | null): Promise<SaveResult> | SaveResult => {
    const publication = latest.current.member?.publication;
    if (!publication) return { kind: "saved" };
    return memberPost({ action: "withdraw", publicationId: publication.id, revokePhoto: true }, { matches: (value) => value.publication === null, toast: toastText });
  };

  const removeMemberPhoto = async (): Promise<SaveResult> => {
    const state = latest.current.member;
    if (!state?.draft) return { kind: "error", message: NOT_LOADED };
    const removeFromDraft = (draft: NonNullable<MemberProfileState["draft"]>, wasPublished: boolean): Promise<SaveResult> => commit({
      run: () => mutate(api.member, jsonInit("PUT", memberRemovePhotoBody(draft)), parseMemberState),
      reread: () => readResource(api.member, parseMemberState),
      matches: (value) => value.draft !== null && value.draft.photo === null,
      adopt: adoptMember,
      toast: wasPublished ? "写真を削除し、非公開にしました" : "削除しました",
    });
    const removeAfterWithdrawal = async (): Promise<SaveResult> => {
      // 非公開化で更新された版を使い、古い version のまま写真削除を送らない。
      const read = await readResource(api.member, parseMemberState);
      if (!alive.current) return { kind: "saved" };
      if (read.kind === "auth") { lost(); return { kind: "auth" }; }
      if (read.kind !== "ok") return { kind: "error", message: UNKNOWN, recheck: removeAfterWithdrawal };
      adoptMember(read.value);
      if (read.value.publication) return { kind: "error", message: CONFLICT };
      if (!read.value.draft) return { kind: "error", message: NOT_LOADED };
      return removeFromDraft(read.value.draft, true);
    };
    // 非公開化の再確認が済んだら、写真削除まで続ける。
    const continueAfterWithdrawal = async (result: SaveResult): Promise<SaveResult> => {
      if (result.kind === "saved") return removeAfterWithdrawal();
      if (result.kind === "error" && result.recheck) {
        return {
          ...result,
          recheck: async () => continueAfterWithdrawal(await result.recheck!()),
        };
      }
      return result;
    };
    // A photo is required to be shown, so taking it away takes the profile down first.
    if (state.publication) {
      const withdrawn = await withdrawMember(null);
      if (withdrawn.kind !== "saved") return continueAfterWithdrawal(withdrawn);
      return removeAfterWithdrawal();
    }
    return removeFromDraft(state.draft, false);
  };

  /** English that is still empty is made first, as on a save; without it the profile would be missing from the English page. */
  const publishMember = async (): Promise<SaveResult> => {
    let draft = latest.current.member?.draft;
    if (!draft) return { kind: "error", message: NOT_LOADED };
    // 英訳が使えない設定では、訳そうとしない（必ず失敗する）。英語が無いことは、そのまま伝える（#912）。
    const fields = englishToMake(draft, translationAvailable);
    const noEnglish = !translationAvailable && missingEnglish(draft).length > 0;
    let englishFailed = false;
    if (fields.length) {
      const english: Partial<Record<"role" | "intro", string>> = {};
      for (const field of fields) {
        const translated = await translateMember(field, draft.ja[field] ?? "");
        if (!alive.current || translated.kind === "auth") return { kind: "auth" };
        if (translated.kind === "ok") english[field] = translated.text;
        else englishFailed = true;
      }
      if (Object.keys(english).length) {
        const body = memberEnglishBody(draft, english);
        const saved = await commit<MemberProfileState>({
          run: () => mutate(api.member, jsonInit("PUT", body), parseMemberState),
          reread: () => readResource(api.member, parseMemberState),
          matches: (value) => fields.every((field) => !english[field] || value.draft?.en?.[field] === normalizeProfileText(english[field])),
          adopt: (value) => { draft = value.draft; adoptMember(value); },
          toast: null,
        });
        if (saved.kind !== "saved" || !draft) return saved;
      }
    }
    return memberPost({ action: "publish", expectedVersion: draft.version, profileConsent: true, photoConsent: true }, {
      matches: (value) => value.publication !== null && value.publication.version === value.draft?.version, toast: englishFailed ? "公開しました。英語は作れませんでした" : noEnglish ? "公開しました。英語は書かれていません" : "公開しました",
    });
  };

  const stopProxy = (): Promise<SaveResult> => memberPost({ action: "proxyPermission", granted: false }, { matches: (value) => value.proxyPermission === null, toast: "事務局の編集をやめました" });

  return {
    api, kind, authLost, toast, setToast, name, bio, media, member,
    host: { saveName: saveHostName, saveBio: saveHostBio, translateBio: translateHostBio, uploadImage: uploadHostImage, removeImage: removeHostImage },
    me: { save: saveMember, translate: translateMember, uploadPhoto: uploadMemberPhoto, removePhoto: removeMemberPhoto, publish: publishMember, unpublish: () => withdrawMember("非公開にしました"), stopProxy },
  };
}

export type HostProfileData = ReturnType<typeof useHostProfile>;
