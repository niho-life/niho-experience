import type { WriteGuide } from "./client-types";
import { counterpartFailureCode, type CounterpartFailureCode, type CounterpartMode } from "./counterpart-words";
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

export type CounterpartResponse =
  | { readonly ok: true; readonly guide: WriteGuide; readonly created: boolean; readonly translated: boolean }
  | { readonly ok: false; readonly status: number; readonly code: CounterpartFailureCode };

/**
 * もう一方の言語の下書きを作る（#928、`POST /write/api/guides/{id}/counterpart`）。`id` は新しい記事の UUID：同じ id の再送は、作り終えた記事を
 * そのまま返す（二重に押しても1本）。失敗は例外にせず、理由の語で返す（画面が言葉にする）。
 */
export async function createGuideCounterpart(articleId: string, input: { readonly id: string; readonly mode: CounterpartMode }): Promise<CounterpartResponse> {
  let response: Response;
  try {
    response = await fetch(`/write/api/guides/${encodeURIComponent(articleId)}/counterpart`, {
      method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    });
  } catch {
    return { ok: false, status: 0, code: "network" };
  }
  const body = await response.json().catch(() => null) as { error?: unknown; guide?: WriteGuide; created?: unknown; translated?: unknown } | null;
  if (!response.ok || body?.guide === undefined) return { ok: false, status: response.status, code: counterpartFailureCode(response.status, body?.error) };
  return { ok: true, guide: body.guide, created: body.created === true, translated: body.translated === true };
}

