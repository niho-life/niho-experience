import { guideCoverStorage } from "@/lib/guide-cover-storage";
import { anthropicTranslator } from "@/lib/translation/anthropic";
import { translationAvailable } from "@/lib/translation/availability";
import { makeGuideCounterpart, type CounterpartMode } from "@/lib/write/counterpart";
import {
  loadWriteContext,
  readWriteJson,
  validArticleId,
  writeApiError,
  writeJson,
  writeMutationAllowed,
  privateGuideArticle,
} from "@/lib/write/server";

type Context = { readonly params: Promise<{ readonly articleId: string }> };
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * 日本語と英語の記事を対にする (#928): `{ id, mode }`, where `id` is the new article's UUID (made by the screen, so a second press or a
 * retry is the same article) and `mode` is "TRANSLATE" (a draft translated from this article) or "EMPTY" (a draft to write from empty).
 * The new draft keeps the category, the related experiences and the cover. Translating is offered only where translation is available
 * (the flag and the key are not touched here); where it is not, only "EMPTY" works and "TRANSLATE" answers 503 before anything is read.
 * 201 with the new article; 200 when it was already made; nothing is made on any other answer.
 */
export async function POST(request: Request, context: Context) {
  if (!writeMutationAllowed(request)) return writeJson({ error: "cross_site_request" }, 403);
  if (new URL(request.url).search) return writeJson({ error: "invalid_input" }, 400);
  const { articleId } = await context.params;
  if (!validArticleId(articleId)) return writeJson({ error: "not_found" }, 404);
  const loaded = await loadWriteContext();
  if (!loaded.ok) return loaded.response;
  const raw = await readWriteJson(request);
  if (!raw.ok) return raw.response;
  const body = raw.value;
  if (typeof body !== "object" || body === null || Array.isArray(body)) return writeJson({ error: "invalid_input" }, 400);
  const keys = Object.keys(body);
  const { id, mode } = body as { id?: unknown; mode?: unknown };
  if (keys.length !== 2 || typeof id !== "string" || !UUID_V4.test(id) || (mode !== "TRANSLATE" && mode !== "EMPTY")) return writeJson({ error: "invalid_input" }, 400);
  const translate = mode === "TRANSLATE";
  if (translate && !translationAvailable()) return writeJson({ error: "translation_unavailable" }, 503);
  const translator = translate ? anthropicTranslator({ timeoutMs: 50_000 }) : null;
  if (translate && translator === null) return writeJson({ error: "translation_unavailable" }, 503);
  try {
    const result = await makeGuideCounterpart(
      { repository: loaded.value.repository, translator, storage: guideCoverStorage() },
      loaded.value.actorId, articleId, { id: id.toLowerCase(), mode: mode as CounterpartMode },
    );
    if (!result.ok) return writeJson({ error: result.failure.error }, result.failure.status);
    return writeJson({ guide: privateGuideArticle(result.article), created: result.created, translated: result.translated }, result.created ? 201 : 200);
  } catch (error) { return writeApiError(error); }
}
