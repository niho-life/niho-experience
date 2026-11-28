import {
  HOST_BIO_LIMITS,
  hostBioLength,
  hostBioTextIssue,
  normalizeHostBioText,
} from "@niho-experience/experience-store/host-bio-rules";

/* ホスト紹介 (#146) form rules, kept apart from the component so they can be tested without a browser. */

export type HostBioState = {
  readonly version: number;
  readonly bioJa: string | null;
  readonly bioEn: string | null;
  readonly englishConfirmed: boolean;
  readonly consentVersion: string | null;
  readonly updatedAtUtc: string | null;
};

export type HostBioLoad = { readonly hostBio: HostBioState; readonly consentVersion: string };

export type HostBioDraft = {
  readonly bioJa: string;
  readonly bioEn: string;
};

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: JsonObject, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const nullableText = (value: unknown): value is string | null => value === null || (typeof value === "string" && value.length > 0);
const instant = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export function parseHostBioState(value: unknown): HostBioState | null {
  if (!isObject(value) || !exactKeys(value, ["version", "bioJa", "bioEn", "englishConfirmed", "consentVersion", "updatedAtUtc"])) return null;
  if (!Number.isSafeInteger(value.version) || Number(value.version) < 0 || typeof value.englishConfirmed !== "boolean"
    || !nullableText(value.bioJa) || !nullableText(value.bioEn) || !nullableText(value.consentVersion)) return null;
  if (value.version === 0) {
    return value.bioJa === null && value.bioEn === null && value.englishConfirmed === false && value.consentVersion === null && value.updatedAtUtc === null
      ? value as HostBioState : null;
  }
  if (value.bioJa === null || value.consentVersion === null || !instant(value.updatedAtUtc) || (value.englishConfirmed && value.bioEn === null)) return null;
  return value as HostBioState;
}

export function parseHostBioLoad(value: unknown): HostBioLoad | null {
  if (!isObject(value) || !exactKeys(value, ["hostBio", "consentVersion"]) || typeof value.consentVersion !== "string") return null;
  const hostBio = parseHostBioState(value.hostBio);
  return hostBio ? { hostBio, consentVersion: value.consentVersion } : null;
}

/** The form's starting text: the last saved Japanese and English. */
export function draftFromState(state: HostBioState): HostBioDraft {
  return { bioJa: state.bioJa ?? "", bioEn: state.bioEn ?? "" };
}

/** Update the host's Japanese draft. Saving is the explicit publication action for both fields. */
export function withJapanese(draft: HostBioDraft, bioJa: string): HostBioDraft {
  return bioJa === draft.bioJa ? draft : { ...draft, bioJa };
}

/** Update the optional English draft. */
export function withEnglish(draft: HostBioDraft, bioEn: string): HostBioDraft {
  return bioEn === draft.bioEn ? draft : { ...draft, bioEn };
}

/** Whether either edited field differs from the last loaded value. */
export function hostBioDraftHasChanges(draft: HostBioDraft, state: HostBioState): boolean {
  return draft.bioJa !== (state.bioJa ?? "") || draft.bioEn !== (state.bioEn ?? "");
}

export type HostBioCount = { readonly length: number; readonly limit: number; readonly remaining: number; readonly over: boolean };

/** The counter counts what is saved (normalized, in code points like the database). */
export function hostBioCount(text: string, locale: "ja" | "en"): HostBioCount {
  const length = hostBioLength(normalizeHostBioText(text));
  const limit = HOST_BIO_LIMITS[locale];
  return { length, limit, remaining: limit - length, over: length > limit };
}

/** A Japanese message for a text that cannot be saved, or null. Empty is not an error until the host saves. */
export function hostBioFieldError(text: string, locale: "ja" | "en"): string | null {
  const issue = hostBioTextIssue(normalizeHostBioText(text), locale);
  if (issue === "TOO_LONG") return `${HOST_BIO_LIMITS[locale]}文字以内にしてください（現在${hostBioCount(text, locale).length}文字）。`;
  if (issue === "CONTROL") return "使えない制御文字が含まれています。文章を貼り直してください。";
  return null;
}

export function canSaveHostBio(draft: HostBioDraft, locked: boolean): boolean {
  if (locked) return false;
  if (hostBioTextIssue(normalizeHostBioText(draft.bioJa), "ja") !== null) return false;
  const english = normalizeHostBioText(draft.bioEn);
  return english.length === 0 || hostBioTextIssue(english, "en") === null;
}

/** The PUT body. Saving publishes the non-empty text currently shown in each field. */
export function hostBioSaveBody(draft: HostBioDraft, state: HostBioState, consentVersion: string) {
  const normalizedEnglish = normalizeHostBioText(draft.bioEn);
  return {
    bioJa: draft.bioJa,
    bioEn: normalizedEnglish.length > 0 ? draft.bioEn : null,
    expectedVersion: state.version === 0 ? null : state.version,
    consentVersion,
  };
}

/** What the saved state publishes, in the host's words. */
export function hostBioPublicationNote(state: HostBioState): string {
  if (state.version === 0) return "ホスト紹介はまだ公開されていません。";
  if (state.englishConfirmed) return "日本語と英語のホスト紹介を公開しています。";
  if (state.bioEn !== null) return "日本語を公開しています。英語は現在の日本語に対応していないため、まだ公開されていません。";
  return "日本語を公開しています。英語はまだ公開されていません。";
}

export type HostBioMutationOutcome =
  | { readonly kind: "CONFIRMED"; readonly state: HostBioState }
  | { readonly kind: "AUTH_REJECTED" }
  | { readonly kind: "CONFLICT" }
  | { readonly kind: "REJECTED" }
  /** Network failure, 5xx or an unreadable body: the save may or may not have happened. */
  | { readonly kind: "UNKNOWN" };

export function hostBioMutationOutcome(status: number, value: unknown): HostBioMutationOutcome {
  if (status === 200) {
    const state = isObject(value) && exactKeys(value, ["hostBio"]) ? parseHostBioState(value.hostBio) : null;
    return state ? { kind: "CONFIRMED", state } : { kind: "UNKNOWN" };
  }
  if (status === 401 || status === 403) return { kind: "AUTH_REJECTED" };
  if (status === 409) return { kind: "CONFLICT" };
  if (status === 400 || status === 413 || status === 422) return { kind: "REJECTED" };
  return { kind: "UNKNOWN" };
}

export type HostBioTranslationOutcome =
  | { readonly kind: "DRAFT"; readonly bioEn: string }
  | { readonly kind: "AUTH_REJECTED" }
  | { readonly kind: "FAILED" };

export function hostBioTranslationOutcome(status: number, value: unknown): HostBioTranslationOutcome {
  if (status === 401 || status === 403) return { kind: "AUTH_REJECTED" };
  if (status !== 200 || !isObject(value) || !exactKeys(value, ["bioEn"]) || typeof value.bioEn !== "string") return { kind: "FAILED" };
  return hostBioTextIssue(normalizeHostBioText(value.bioEn), "en") === null ? { kind: "DRAFT", bioEn: value.bioEn } : { kind: "FAILED" };
}

/** After an unknown result, the re-read tells whether the host's text was saved. */
export function savedMatchesDraft(state: HostBioState, draft: HostBioDraft): boolean {
  if (state.bioJa !== normalizeHostBioText(draft.bioJa)) return false;
  const normalizedEnglish = normalizeHostBioText(draft.bioEn);
  if (normalizedEnglish.length === 0) return state.bioEn === null && !state.englishConfirmed;
  return state.englishConfirmed && state.bioEn === normalizedEnglish;
}

/** The request whose result is unknown: a save (PUT) or a withdrawal (DELETE). */
export type HostBioUnknownOperation = "PUT" | "DELETE";

export type HostBioUnknownResolution = "SAVED" | "NOT_SAVED" | "WITHDRAWN" | "NOT_WITHDRAWN";

/**
 * What the re-read says about an unknown request. A save succeeded when the saved text is the host's. A withdrawal
 * succeeded when no bio exists any more, never when the saved text differs from the draft (that is what a withdrawal
 * leaves behind); judging it like a save would tell the host to save again and publish the withdrawn text.
 */
export function resolveUnknownResult(operation: HostBioUnknownOperation, state: HostBioState, draft: HostBioDraft): HostBioUnknownResolution {
  if (operation === "DELETE") return state.version === 0 ? "WITHDRAWN" : "NOT_WITHDRAWN";
  return savedMatchesDraft(state, draft) ? "SAVED" : "NOT_SAVED";
}
