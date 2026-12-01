import { StoreConflictError } from "@niho-experience/experience-store";
import { coverFromPhotoRecord } from "@/lib/write/guide-photo";
import {
  loadWriteContext,
  parseWritePatch,
  privateGuideArticle,
  readWriteJson,
  validArticleId,
  writeApiError,
  writeJson,
  writeMutationAllowed,
} from "@/lib/write/server";

type Context = { readonly params: Promise<{ readonly articleId: string }> };
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: Context) {
  if (new URL(request.url).search) return writeJson({ error: "invalid_input" }, 400);
  const { articleId } = await context.params;
  if (!validArticleId(articleId)) return writeJson({ error: "not_found" }, 404);
  const loaded = await loadWriteContext();
  if (!loaded.ok) return loaded.response;
  try {
    return writeJson({ guide: privateGuideArticle(await loaded.value.repository.getArticle(loaded.value.actorId, articleId)) });
  } catch (error) { return writeApiError(error); }
}

export async function PATCH(request: Request, context: Context) {
  if (!writeMutationAllowed(request)) return writeJson({ error: "cross_site_request" }, 403);
  if (new URL(request.url).search) return writeJson({ error: "invalid_input" }, 400);
  const { articleId } = await context.params;
  if (!validArticleId(articleId)) return writeJson({ error: "not_found" }, 404);
  const loaded = await loadWriteContext();
  if (!loaded.ok) return loaded.response;
  const raw = await readWriteJson(request);
  if (!raw.ok) return raw.response;
  const input = parseWritePatch(raw.value);
  if (!input) return writeJson({ error: "invalid_input" }, 400);
  try {
    // カバーの許諾・クレジットは、上げた写真の記録から入れる（#926。画面が送らなくても、古い画面が送ってきても同じ）。
    const draft = input.draft.cover
      ? { ...input.draft, cover: await coverFromPhotoRecord(loaded.value, articleId, input.draft.cover, input.draft.content?.author?.name) }
      : input.draft;
    const article = await loaded.value.repository.saveDraft(loaded.value.actorId, articleId, draft, input.expectedRevision);
    return writeJson({ guide: privateGuideArticle(article) });
  } catch (error) {
    // 理由の語のある断り（#927）：一度でも公開した記事の言語は変えられない。記事の URL が別の記事と重なった。
    // 画面は競合と同じに扱うか（言語）、URL を付け直す（重なり）。CLI と API の呼び手は理由の語で見分ける。
    if (error instanceof StoreConflictError && (error.detail?.reason === "GUIDE_LANGUAGE_LOCKED" || error.detail?.reason === "GUIDE_SLUG_TAKEN")) return writeJson({ error: "conflict", reason: error.detail.reason }, 409);
    return writeApiError(error);
  }
}
