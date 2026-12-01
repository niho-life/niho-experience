import type { WriteGuide } from "./client-types";
import { isWritePublishReason, type WritePublishReason } from "./publish-reason";

/** 保存の断りに、store が足す理由の語（#927）。公開の断りの `reason`（`WritePublishReason`）とは別。 */
export type WriteSaveReason = "GUIDE_SLUG_TAKEN" | "GUIDE_LANGUAGE_LOCKED";
const SAVE_REASONS: readonly unknown[] = ["GUIDE_SLUG_TAKEN", "GUIDE_LANGUAGE_LOCKED"];
const isSaveReason = (value: unknown): value is WriteSaveReason => SAVE_REASONS.includes(value);

export type WriteApiErrorKind = "unauthenticated" | "forbidden" | "guide-link-unavailable" | "conflict" | "invalid" | "not-found" | "unavailable";

export class WriteApiError extends Error {
  /** 公開の拒否には、サーバーが理由の語を足す（#922）。無ければ、画面は理由を言わない。 */
  constructor(readonly kind: WriteApiErrorKind, readonly status: number, readonly reason?: WritePublishReason, readonly saveReason?: WriteSaveReason) {
    super(kind);
    this.name = "WriteApiError";
  }
}

function kindForStatus(status: number): WriteApiErrorKind {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not-found";
  if (status === 409) return "conflict";
  if (status === 422) return "guide-link-unavailable";
  if (status >= 400 && status < 500) return "invalid";
  return "unavailable";
}

export async function writeApi<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init });
  } catch {
    throw new WriteApiError("unavailable", 0);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { reason?: unknown } | null;
    throw new WriteApiError(kindForStatus(response.status), response.status, isWritePublishReason(body?.reason) ? body.reason : undefined, isSaveReason(body?.reason) ? body.reason : undefined);
  }
  return response.json() as Promise<T>;
}

export type GuideResponse = { readonly guide: WriteGuide };
