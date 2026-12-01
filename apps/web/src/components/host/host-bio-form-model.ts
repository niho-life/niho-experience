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

/** After an unknown result, the re-read tells whether the host's text was saved. */
export function savedMatchesDraft(state: HostBioState, draft: HostBioDraft): boolean {
  if (state.bioJa !== normalizeHostBioText(draft.bioJa)) return false;
  const normalizedEnglish = normalizeHostBioText(draft.bioEn);
  if (normalizedEnglish.length === 0) return state.bioEn === null && !state.englishConfirmed;
  return state.englishConfirmed && state.bioEn === normalizedEnglish;
}
