import { randomUUID } from "node:crypto";
import { GuideCoverImageError, processGuideCoverImage, readGuideCoverInput } from "@/lib/guide-cover-image";
import { guideCoverStorage } from "@/lib/guide-cover-storage";
import { autoPhotoCredit } from "@/lib/write/guide-photo";
import {
  loadWriteContext,
  validArticleId,
  writeApiError,
  writeJson,
  writeMutationAllowed,
} from "@/lib/write/server";

type Context = { readonly params: Promise<{ readonly articleId: string }> };
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request, context: Context) {
  if (new URL(request.url).search) return writeJson({ error: "invalid_input" }, 400);
  const { articleId } = await context.params;
  if (!validArticleId(articleId)) return writeJson({ error: "not_found" }, 404);
  const loaded = await loadWriteContext();
  if (!loaded.ok) return loaded.response;
  try {
    return writeJson({ assets: await loaded.value.repository.listReadyMediaAssets(loaded.value.actorId, articleId) });
  } catch (error) { return writeApiError(error); }
}

export async function POST(request: Request, context: Context) {
  if (!writeMutationAllowed(request)) return writeJson({ error: "cross_site_request" }, 403);
  if (new URL(request.url).search) return writeJson({ error: "invalid_input" }, 400);
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "image/jpeg" && mediaType !== "image/png") return writeJson({ error: "unsupported_format" }, 415);
  const { articleId } = await context.params;
  if (!validArticleId(articleId)) return writeJson({ error: "not_found" }, 404);
  const loaded = await loadWriteContext();
  if (!loaded.ok) return loaded.response;
  const storage = guideCoverStorage();
  if (!storage) return writeJson({ error: "media_storage_unavailable" }, 503);

  let processed: Awaited<ReturnType<typeof processGuideCoverImage>>;
  try {
    processed = await processGuideCoverImage(await readGuideCoverInput(request));
  } catch (error) {
    if (error instanceof GuideCoverImageError) {
      const status = error.code === "payload_too_large" ? 413 : error.code === "unsupported_format" ? 415 : 400;
      return writeJson({ error: error.code }, status);
    }
    return writeJson({ error: "invalid_image" }, 400);
  }

  const assetId = randomUUID();
  const objectKey = `guide-media/${assetId}.jpg`;
  let registered = false;
  let ready = false;
  try {
    // 記事の読込やクレジット決定に失敗しても、READYになった後のDB行だけが残らないよう先に終える。
    const article = await loaded.value.repository.getArticle(loaded.value.actorId, articleId);
    const publicCredit = autoPhotoCredit(loaded.value, article);
    await loaded.value.repository.createMediaAsset(loaded.value.actorId, articleId, { id: assetId, objectKey });
    registered = true;
    await storage.write(objectKey, processed.bytes);
    const asset = await loaded.value.repository.markMediaAssetReady(loaded.value.actorId, articleId, assetId, {
      width: processed.width,
      height: processed.height,
      byteSize: processed.bytes.byteLength,
      publicCredit,
    });
    // READY化・許諾記録・クレジットを同じDBトランザクションで確定する（#926）。この後の失敗処理でREADYの画像を消さない。
    ready = true;
    return writeJson({
      asset: {
        id: asset.id,
        width: asset.width,
        height: asset.height,
        publicCredit: asset.publicCredit,
        webConfirmed: asset.webConfirmedAtUtc !== undefined,
        previewUrl: `/write/api/guides/${encodeURIComponent(articleId)}/media/${encodeURIComponent(asset.id)}`,
      },
    }, 201);
  } catch (error) {
    // 完了前はDBの行を先に無効化する。DB側に失敗したらblobを残し、READY行が欠けたblobを指す状態にしない。
    // READY後はblobと行をそのまま保つ。両方の確定はmarkMediaAssetReadyの1 transactionで済んでいる。
    if (registered && !ready) {
      const revoked = await loaded.value.repository.revokeMediaAsset(loaded.value.actorId, articleId, assetId)
        .then(() => true)
        .catch(() => false);
      if (revoked) await storage.remove(objectKey).catch(() => undefined);
    }
    return writeApiError(error);
  }
}
