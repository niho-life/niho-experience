import { describe, expect, it, vi } from "vitest";
import { imageSizeFrom, photoKind, photoPlan, photoServerReason, preparePhoto, PHOTO_COPY, PHOTO_MAX_BYTES, type PhotoEnvironment } from "./host-photo-prepare";

function pngHead(width: number, height: number): Uint8Array<ArrayBuffer> {
  const head = new Uint8Array(33);
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(head.buffer);
  view.setUint32(16, width); view.setUint32(20, height);
  return head;
}
/** SOI, an APP0 segment, then SOF0 with the size. */
function jpegHead(width: number, height: number): Uint8Array<ArrayBuffer> {
  const head = new Uint8Array(2 + 18 + 19);
  head.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0, 0, 1, 0, 1, 0, 0]);
  head.set([0xff, 0xc0, 0x00, 0x11, 0x08], 20);
  const view = new DataView(head.buffer);
  view.setUint16(25, height); view.setUint16(27, width);
  return head;
}
const heicHead = () => new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]);
const fileOf = (head: Uint8Array<ArrayBuffer>, name: string, extra = 0) => new File([head, new Uint8Array(extra)], name, { type: name.endsWith(".png") ? "image/png" : "image/jpeg" });

describe("写真を送る前に整える：判定 (#891)", () => {
  it("tells the format from the first bytes, not from the name", () => {
    expect(photoKind(jpegHead(10, 10))).toBe("jpeg");
    expect(photoKind(pngHead(10, 10))).toBe("png");
    expect(photoKind(heicHead())).toBe("heic");
    expect(photoKind(new TextEncoder().encode("GIF89a......"))).toBe("other");
    expect(photoKind(new Uint8Array(0))).toBe("other");
  });

  it("reads the size from the header of a PNG or a JPEG, and says nothing for anything else", () => {
    expect(imageSizeFrom(pngHead(5000, 4000))).toEqual({ width: 5000, height: 4000 });
    expect(imageSizeFrom(jpegHead(4032, 3024))).toEqual({ width: 4032, height: 3024 });
    expect(imageSizeFrom(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 2]))).toBeNull();
    expect(imageSizeFrom(heicHead())).toBeNull();
  });

  it("keeps a photo that is inside the limits, and shrinks the long edge to 2,400 for one that is not (never enlarging)", () => {
    expect(photoPlan({ size: 3_000_000, width: 4032, height: 3024 })).toEqual({ action: "keep" });
    expect(photoPlan({ size: PHOTO_MAX_BYTES, width: 4000, height: 4000 })).toEqual({ action: "keep" });
    expect(photoPlan({ size: PHOTO_MAX_BYTES + 1, width: 4000, height: 3000 })).toEqual({ action: "resize", width: 2400, height: 1800 });
    expect(photoPlan({ size: 5_000_000, width: 5000, height: 4000 })).toEqual({ action: "resize", width: 2400, height: 1920 });
    expect(photoPlan({ size: 9_000_000, width: 4001, height: 4000 })).toEqual({ action: "resize", width: 2400, height: 2399 });
    expect(photoPlan({ size: 1_000_000, width: 13_000, height: 100 })).toEqual({ action: "resize", width: 2400, height: 18 });
    expect(photoPlan({ size: PHOTO_MAX_BYTES + 1, width: 1200, height: 800 })).toEqual({ action: "resize", width: 1200, height: 800 });
  });

  it("names the server's reasons for a photo that still did not pass, and knows no others", () => {
    expect(photoServerReason("PAYLOAD_TOO_LARGE")).toContain("10MB");
    expect(photoServerReason("IMAGE_TOO_LARGE")).toContain("長辺 12,000px");
    expect(photoServerReason("UNSUPPORTED_FORMAT")).toContain("JPEG か PNG");
    expect(photoServerReason("INVALID_IMAGE")).toContain("読み込めませんでした");
    expect(photoServerReason("SOMETHING_ELSE")).toBeNull();
  });
});

describe("写真を送る前に整える：preparePhoto (#891)", () => {
  const environment = (size: number): PhotoEnvironment & { toJpeg: ReturnType<typeof vi.fn> } => ({ toJpeg: vi.fn(async () => new Blob([new Uint8Array(size)], { type: "image/jpeg" })) });

  it("hands back the very same file when it is inside the limits", async () => {
    const file = fileOf(jpegHead(4032, 3024), "IMG_1.jpg", 2000);
    const env = environment(1);
    const result = await preparePhoto(file, env);
    expect(result).toEqual({ ok: true, file, resized: false });
    expect(env.toJpeg).not.toHaveBeenCalled();
  });

  it("shrinks one over 10MB to a JPEG of the long edge 2,400px, named .jpg, and tells it was resized", async () => {
    const file = fileOf(pngHead(4000, 3000), "big photo.png", PHOTO_MAX_BYTES);
    const env = environment(1_500_000);
    const result = await preparePhoto(file, env);
    expect(env.toJpeg).toHaveBeenCalledWith(file, 2400, 0.9);
    expect(result.ok && result.resized).toBe(true);
    if (result.ok) {
      expect(result.file.name).toBe("big photo.jpg");
      expect(result.file.type).toBe("image/jpeg");
      expect(result.file.size).toBe(1_500_000);
    }
  });

  it("shrinks one over 16 million pixels even when its file is small", async () => {
    const env = environment(900_000);
    const result = await preparePhoto(fileOf(pngHead(5000, 4000), "wide.png", 100), env);
    expect(env.toJpeg).toHaveBeenCalledWith(expect.anything(), 2400, 0.9);
    expect(result.ok).toBe(true);
  });

  it("tries a lower quality when the first result is still too heavy, and gives a reason when none fits", async () => {
    const file = fileOf(pngHead(6000, 6000), "huge.png", 10);
    const sizes = [PHOTO_MAX_BYTES + 1, 1_000_000];
    const stepped: PhotoEnvironment & { toJpeg: ReturnType<typeof vi.fn> } = { toJpeg: vi.fn(async () => new Blob([new Uint8Array(sizes.shift() ?? 1)])) };
    expect((await preparePhoto(file, stepped)).ok).toBe(true);
    expect(stepped.toJpeg.mock.calls.map((call) => call[2])).toEqual([0.9, 0.8]);
    const never: PhotoEnvironment = { toJpeg: async () => new Blob([new Uint8Array(PHOTO_MAX_BYTES + 1)]) };
    expect(await preparePhoto(file, never)).toEqual({ ok: false, message: PHOTO_COPY.tooHeavy });
  });

  it("says why, and what to choose instead, for HEIC, for another format and for a failing decode", async () => {
    const env = environment(1);
    expect(await preparePhoto(new File([heicHead()], "IMG_2.heic", { type: "image/heic" }), env)).toEqual({ ok: false, message: PHOTO_COPY.unsupportedHeic });
    expect(PHOTO_COPY.unsupportedHeic).toContain("JPEG か PNG");
    expect(await preparePhoto(new File([new TextEncoder().encode("GIF89a........")], "a.gif", { type: "image/gif" }), env)).toEqual({ ok: false, message: PHOTO_COPY.unsupported });
    // 縦横が読めない（切れている）JPEG は、範囲内なら断らずにサーバーへ送る。サーバーが理由を返す（INVALID_IMAGE → 「読み込めませんでした」）。
    const cut = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "cut.jpg", { type: "image/jpeg" });
    expect(await preparePhoto(cut, env)).toEqual({ ok: true, file: cut, resized: false });
    const broken: PhotoEnvironment = { toJpeg: async () => { throw new Error("decode"); } };
    expect(await preparePhoto(fileOf(pngHead(5000, 4000), "x.png", 10), broken)).toEqual({ ok: false, message: PHOTO_COPY.unreadable });
  });

  it("does not refuse a JPEG only because its size cannot be read from the head: inside the limits it goes to the server as it is, over 10MB it is shrunk by what the browser reads (#891)", async () => {
    // 先頭の1MB に縦横の印（SOF）が無い JPEG：印の前に長い付属の情報がある。
    const longHead = new Uint8Array(1024 * 1024 + 16);
    longHead.set([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]);
    const env = environment(1_000_000);
    const small = new File([longHead], "long-exif.jpg", { type: "image/jpeg" });
    expect(await preparePhoto(small, env)).toEqual({ ok: true, file: small, resized: false });
    expect(env.toJpeg).not.toHaveBeenCalled();
    const big = new File([longHead, new Uint8Array(PHOTO_MAX_BYTES)], "long-exif-big.jpg", { type: "image/jpeg" });
    const shrunk = await preparePhoto(big, env);
    expect(shrunk.ok && shrunk.resized).toBe(true);
    expect(env.toJpeg).toHaveBeenCalledWith(big, 2400, 0.9);
  });

  it("asks the browser to fit the long edge, leaving the size to the oriented picture it reads: the environment gets only the edge, never a width and a height (#891)", async () => {
    const env = environment(500_000);
    await preparePhoto(fileOf(jpegHead(5000, 4000), "phone.jpg", 10), env);
    const call = env.toJpeg.mock.calls[0]!;
    expect(call).toHaveLength(3);
    expect(call.slice(1)).toEqual([2400, 0.9]);
  });
});
