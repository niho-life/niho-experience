/*
 * 写真を、送る前にブラウザーで整える (#891)。サーバーは JPEG か PNG の 10MB・1600万画素・長辺 12,000px までしか受け付けず、
 * それを超えると理由を言わずに失敗していた（`guide-cover-image.ts`）。大きい写真は、ここで長辺 2,400px（サーバーが保存する大きさ）に縮めてから送る。
 *
 * - 向きは、ブラウザーが読み込むときに写真の向きどおりに直し（`imageOrientation: "from-image"`）、できあがりの JPEG には向きの印を残さない。
 *   縮める大きさは、向きを直したあとの実際の縦横（読み込んだ画像の大きさ）から決める。ファイルの先頭から読む縦横は回す前のもので、
 *   向きが 5〜8（スマホで縦に撮った写真）だと縦と横が逆になるため、縮める比にも、描く枠にも使わない（使うのは、縮めるかどうかの判定だけ。画素数と長辺は、回しても変わらない）。
 *   色は、キャンバスの sRGB へ変換される（サーバーも sRGB の JPEG にそろえる）。向きも色も変わらない。
 * - 範囲に収まっている写真は、そのまま送る（触らない）。
 * - 使えない形式（HEIC など）と、読めない写真は、理由と次にすることを言う。
 * 判定（`photoPlan`・`imageSizeFrom`・言葉）は、ブラウザーを使わない純粋な関数。
 */

export const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
export const PHOTO_MAX_PIXELS = 16_000_000;
export const PHOTO_MAX_INPUT_EDGE = 12_000;
/** サーバーが保存する長辺。縮めるときも、この大きさにする。 */
export const PHOTO_TARGET_EDGE = 2400;

export const PHOTO_COPY = {
  unsupportedHeic: "HEIC の写真は追加できません。JPEG か PNG の写真を選んでください。",
  unsupported: "この形式の写真は追加できません。JPEG か PNG の写真を選んでください。",
  unreadable: "この写真を読み込めませんでした。別の写真を選ぶか、JPEG か PNG に書き出してから選んでください。",
  tooHeavy: "この写真は大きすぎて、小さくできませんでした。もっと小さい写真を選んでください。",
  resizing: "写真を、追加できる大きさに小さくしています…",
} as const;

/** 送ったあとに、サーバーが返す理由（縮めても通らなかったとき）。 */
const SERVER_REASON: Readonly<Record<string, string>> = {
  PAYLOAD_TOO_LARGE: "写真が大きすぎます（10MB まで）。小さい写真を選んでください。",
  IMAGE_TOO_LARGE: "写真が大きすぎます（長辺 12,000px・1,600万画素まで）。小さい写真を選んでください。",
  UNSUPPORTED_FORMAT: PHOTO_COPY.unsupported,
  INVALID_IMAGE: PHOTO_COPY.unreadable,
};

/** 写真を送ったときのサーバーの理由（`error.code`）を、画面の言葉に。知らない理由は null。 */
export function photoServerReason(code: string): string | null {
  return SERVER_REASON[code] ?? null;
}

const isJpeg = (bytes: Uint8Array) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
const isPng = (bytes: Uint8Array) => bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte);

export type PhotoKind = "jpeg" | "png" | "heic" | "other";

/** ファイルの先頭の印で、形式を見分ける（ファイル名や type は当てにしない）。HEIC は `ftyp` のあとの `heic`・`heix`・`mif1` など。 */
export function photoKind(head: Uint8Array): PhotoKind {
  if (isJpeg(head)) return "jpeg";
  if (isPng(head)) return "png";
  if (head.length >= 12 && String.fromCharCode(head[4]!, head[5]!, head[6]!, head[7]!) === "ftyp") {
    const brand = String.fromCharCode(head[8]!, head[9]!, head[10]!, head[11]!);
    if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1", "avif"].includes(brand)) return "heic";
  }
  return "other";
}

/** JPEG の SOF、PNG の IHDR から、幅と高さを読む（全部を読み込まずに）。読めなければ null。 */
export function imageSizeFrom(bytes: Uint8Array): { width: number; height: number } | null {
  if (isPng(bytes)) {
    if (bytes.length < 24) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (!isJpeg(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) { at += 1; continue; }
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    const length = view.getUint16(at + 2);
    // SOF0〜SOF15（DHT・JPG・DAC を除く）に、高さと幅がある。
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    at += 2 + length;
  }
  return null;
}

export type PhotoPlan =
  | { readonly action: "keep" }
  | { readonly action: "resize"; readonly width: number; readonly height: number };

/** 範囲に収まっていればそのまま、超えていれば長辺 2,400px に縮める（広げはしない）。 */
export function photoPlan(input: { readonly size: number; readonly width: number; readonly height: number }): PhotoPlan {
  const { size, width, height } = input;
  const within = size <= PHOTO_MAX_BYTES && width * height <= PHOTO_MAX_PIXELS && width <= PHOTO_MAX_INPUT_EDGE && height <= PHOTO_MAX_INPUT_EDGE;
  if (within) return { action: "keep" };
  const scale = Math.min(1, PHOTO_TARGET_EDGE / Math.max(width, height));
  return { action: "resize", width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type PhotoPrepared =
  | { readonly ok: true; readonly file: File; readonly resized: boolean }
  | { readonly ok: false; readonly message: string };

/** ブラウザーの画像の道具。テストでは差し替える。 */
export interface PhotoEnvironment {
  /** 写真の向きどおりに直し、長辺が `maxEdge` に収まる（広げない）JPEG にして返す。大きさは、向きを直したあとの実際の縦横から決める。 */
  readonly toJpeg: (file: File, maxEdge: number, quality: number) => Promise<Blob>;
}

const browserEnvironment: PhotoEnvironment = {
  async toJpeg(file, maxEdge, quality) {
    // 向きは写真の印どおりに直した状態で、縮めずに読み込む。縮める比は、その実際の縦横（`bitmap.width`・`bitmap.height`）から求める。
    let bitmap: ImageBitmap;
    try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch { bitmap = await createImageBitmap(file); }
    try {
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("canvas");
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, width, height);
      return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob"))), "image/jpeg", quality));
    } finally { bitmap.close(); }
  },
};

const jpegName = (name: string) => `${name.replace(/\.[^./\\]+$/, "") || "photo"}.jpg`;

/**
 * 選んだ写真を、送れる形にする。範囲内ならそのまま返し、超えていれば縮めた JPEG を返す。
 * 使えない形式・読めない写真・縮めても 10MB に収まらない写真は、理由を返す。
 */
export async function preparePhoto(file: File, environment: PhotoEnvironment = browserEnvironment): Promise<PhotoPrepared> {
  let head: Uint8Array;
  try { head = new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer()); }
  catch { return { ok: false, message: PHOTO_COPY.unreadable }; }
  const kind = photoKind(head);
  if (kind === "heic") return { ok: false, message: PHOTO_COPY.unsupportedHeic };
  if (kind === "other") return { ok: false, message: PHOTO_COPY.unsupported };
  // 先頭に縦横の印が無い（長い付属の情報のあとにある）写真は、確かめられないだけで断らない：範囲内の大きさなら、そのままサーバーへ送る（サーバーが決める）。
  const size = imageSizeFrom(head);
  const known = size !== null && size.width >= 1 && size.height >= 1;
  const plan: PhotoPlan = known ? photoPlan({ size: file.size, width: size.width, height: size.height }) : file.size > PHOTO_MAX_BYTES ? { action: "resize", width: 0, height: 0 } : { action: "keep" };
  if (plan.action === "keep") return { ok: true, file, resized: false };
  try {
    for (const quality of [0.9, 0.8, 0.7]) {
      const blob = await environment.toJpeg(file, PHOTO_TARGET_EDGE, quality);
      if (blob.size <= PHOTO_MAX_BYTES) return { ok: true, file: new File([blob], jpegName(file.name), { type: "image/jpeg", lastModified: Date.now() }), resized: true };
    }
    return { ok: false, message: PHOTO_COPY.tooHeavy };
  } catch {
    return { ok: false, message: PHOTO_COPY.unreadable };
  }
}
