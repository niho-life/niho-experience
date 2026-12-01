import { apiErrorCode, hostApiPath, isProviderRequired } from "@/lib/host/api-path";

/*
 * ホストのプロフィール画面 (#835) の通信。結果は種類で返し、画面は「保存できたか分からない」(unknown) を
 * 読み直しで確かめる。unknown のときに PUT を黙って送り直すことはしない。
 */

export type Read<T> = { kind: "ok"; value: T } | { kind: "auth" } | { kind: "provider-required" } | { kind: "failed" };

export type Mutation<T> =
  | { kind: "ok"; value: T }
  | { kind: "auth" }
  | { kind: "provider-required" }
  | { kind: "conflict" }
  | { kind: "rejected"; code: string; status: number; /** The rule and the field a refused public name names (#911); absent from an older server. */ reason?: string; field?: string }
  /** Network failure, 5xx or an unreadable body: the change may or may not have happened. */
  | { kind: "unknown" };

const isAbort = (reason: unknown) => reason instanceof DOMException && reason.name === "AbortError";

export async function readResource<T>(url: string, parse: (body: unknown) => T | null, signal?: AbortSignal): Promise<Read<T>> {
  try {
    const response = await fetch(url, { cache: "no-store", credentials: "same-origin", signal });
    if (response.status === 401 || response.status === 403) return { kind: "auth" };
    const body: unknown = await response.json().catch(() => null);
    if (isProviderRequired(response.status, body)) return { kind: "provider-required" };
    const value = response.ok ? parse(body) : null;
    return value === null ? { kind: "failed" } : { kind: "ok", value };
  } catch (reason) {
    if (isAbort(reason)) throw reason;
    return { kind: "failed" };
  }
}

/** `error.reason` and `error.field` of a refusal, when the server named them. */
function rejectionDetail(body: unknown): { reason?: string; field?: string } {
  const error = typeof body === "object" && body !== null && "error" in body ? (body as { error?: unknown }).error : null;
  if (typeof error !== "object" || error === null) return {};
  const { reason, field } = error as { reason?: unknown; field?: unknown };
  return { ...(typeof reason === "string" ? { reason } : {}), ...(typeof field === "string" ? { field } : {}) };
}

export async function mutate<T>(url: string, init: RequestInit, parse: (body: unknown) => T | null): Promise<Mutation<T>> {
  try {
    const response = await fetch(url, { cache: "no-store", credentials: "same-origin", ...init });
    const body: unknown = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) return { kind: "auth" };
    if (isProviderRequired(response.status, body)) return { kind: "provider-required" };
    if (response.status === 409) return { kind: "conflict" };
    if (response.status === 400 || response.status === 413 || response.status === 415 || response.status === 422) {
      return { kind: "rejected", code: apiErrorCode(body), status: response.status, ...rejectionDetail(body) };
    }
    if (response.status !== 200 && response.status !== 201) return { kind: "unknown" };
    const value = parse(body);
    return value === null ? { kind: "unknown" } : { kind: "ok", value };
  } catch {
    return { kind: "unknown" };
  }
}

export const jsonInit = (method: "PUT" | "POST" | "DELETE", body: unknown): RequestInit => ({
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

export type Translation = { kind: "ok"; text: string } | { kind: "auth" } | { kind: "failed" };

/** A translation draft: nothing is saved by it. */
export async function translate(url: string, body: unknown, pick: (value: unknown) => string | null): Promise<Translation> {
  try {
    const response = await fetch(url, { ...jsonInit("POST", body), cache: "no-store", credentials: "same-origin" });
    if (response.status === 401 || response.status === 403) return { kind: "auth" };
    const value: unknown = await response.json().catch(() => null);
    const text = response.ok ? pick(value) : null;
    return text ? { kind: "ok", text } : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

export function profileApi(providerId: string) {
  return {
    publicName: hostApiPath("/host/api/public-name", providerId),
    bio: hostApiPath("/host/api/host-bio", providerId),
    bioTranslation: hostApiPath("/host/api/host-bio/translation", providerId),
    media: hostApiPath("/host/api/provider-media", providerId),
    mediaUpload: hostApiPath("/host/api/provider-media/upload", providerId),
    mediaAsset: (assetId: string) => hostApiPath(`/host/api/provider-media/${encodeURIComponent(assetId)}`, providerId),
    /** The member API names the host in its path; a query string is refused. */
    member: `/host/api/member-profiles/${encodeURIComponent(providerId)}`,
  };
}

/** What a dialog's save came to. `recheck` is a GET-only retry for "could not tell if it was saved". */
export type SaveResult =
  | { kind: "saved" }
  | { kind: "error"; message: string; recheck?: () => Promise<SaveResult>; /** The words end with the way to ask NIHO (a name only NIHO may give). */ contact?: true }
  | { kind: "auth" };
