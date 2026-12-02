import type { WriteMediaAsset } from "./client-types";

export const PHOTO_TYPES: readonly string[] = ["image/jpeg", "image/png"];
export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
/** 1つの記事に入れられる、本文の写真の数（store が、これを超える本文の保存を断る）。 */
export const PHOTO_MAX_COUNT = 10;

/** 入れられない写真の理由（入れられるなら null）。 */
export function photoFileProblem(file: Pick<File, "name" | "type" | "size">): string | null {
  const name = file.name || "写真";
  if (!file.type.startsWith("image/")) return `「${name}」は写真ではありません。JPEG / PNG（10MB以下）を選んでください。`;
  if (!PHOTO_TYPES.includes(file.type)) return `「${name}」は入れられません。JPEG か PNG にしてください。`;
  if (file.size > PHOTO_MAX_BYTES) return `「${name}」は大きすぎます。10MB以下にしてください。`;
  return null;
}

/** 記事の写真を上げる。上げたら、それだけで使える（許諾の記録とクレジットは、サーバーが入れる、#926）。 */
export function uploadGuidePhoto(articleId: string, file: File, onProgress: (value: number) => void): Promise<{ asset: WriteMediaAsset }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/write/api/guides/${encodeURIComponent(articleId)}/media`);
    request.setRequestHeader("content-type", file.type);
    request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100)); };
    request.onerror = () => reject(new Error("network"));
    request.onload = () => {
      if (request.status < 200 || request.status >= 300) { reject(new Error(String(request.status))); return; }
      try { resolve(JSON.parse(request.responseText) as { asset: WriteMediaAsset }); }
      catch { reject(new Error("invalid response")); }
    };
    request.send(file);
  });
}

/** 写真の画像の場所（記事のものだけ。認証つき）。 */
export const guidePhotoSrc = (articleId: string, assetId: string) => `/write/api/guides/${encodeURIComponent(articleId)}/media/${encodeURIComponent(assetId)}`;
