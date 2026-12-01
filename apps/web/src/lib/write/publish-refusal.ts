import { StoreConflictError, StoreGuideProductLinkUnavailableError, StoreValidationError } from "@niho-experience/experience-store";
import type { WritePublishReason } from "./publish-reason";

/**
 * Why the store refused a publication, in a word the screen can say (#922). The store has no code for it, so this reads the
 * message of each refusal `commitPublication` can raise (pinned by `publish-reason.test.ts`); anything else is null and the
 * screen says only that it could not publish.
 */
export function publishRefusalReason(error: unknown): WritePublishReason | null {
  if (error instanceof StoreGuideProductLinkUnavailableError) return "links";
  const message = error instanceof Error ? error.message : "";
  if (error instanceof StoreValidationError) {
    if (/must have a Japanese title and body|title and body must use Latin script/.test(message)) return "script";
    if (/^guide\.title must contain/.test(message)) return "title";
    if (/needs at least one ## heading/.test(message)) return "heading";
    if (/nests a note|closes no note/.test(message)) return "note";
    if (/CONFIRM marker/.test(message)) return "confirm";
    if (/without a lead needs an opening body paragraph/.test(message)) return "lead";
    if (/Every guide figure must have confirmed Web publication rights/.test(message)) return "figures";
    if (/^guide\.cover\.|cover Web publication permission/.test(message)) return "cover";
    if (/may link at most three products|product links must be unique/.test(message)) return "links";
  }
  if (error instanceof StoreConflictError) {
    if (/selected guide photo is no longer available/.test(message)) return "photo";
    if (/selected guide category is no longer active/.test(message)) return "category";
  }
  return null;
}
