/**
 * 記事（`/write`）の入口を出すかどうかの判定を、ここ1か所にまとめる（#870）。
 *
 * これまでは PC（`(console)/layout.tsx` が常に `/write` を渡す）とスマホ（`menu/page.tsx` が
 * `nihoWriterEnabled` を見る）で条件が違い、PC では開くと「記事機能を準備中です」になることがあった。
 * `/write` が実際に受け付ける条件（`loadWriteContext`）と同じ式を、入口とページの両方で使う。
 */

export const WRITE_PATH = "/write";

/**
 * 記事の保存・公開を受け付けられる状態か。http の接続で、公開サイトが同じ DB を読んでいないうちは、
 * 公開しても旅行者に見えないので受け付けない（`loadWriteContext` の 503 `write_not_ready`）。
 */
export function writeFeatureReady(config: { readonly apiMode: string; readonly guidePublicSource: string }): boolean {
  return config.apiMode !== "http" || config.guidePublicSource === "database";
}

/** 記事の入口を出せる役割。ホストのオーナーだけ（`/write` の権限と同じ）。 */
export function writeEntryRoleAllowed(memberRole: string | null | undefined): boolean {
  return memberRole === "OWNER";
}

/** ホスト画面の入口が使う行き先。準備中なら `undefined`（入口を出さない）。 */
export function writeEntryPath(config: { readonly apiMode: string; readonly guidePublicSource: string }): string | undefined {
  return writeFeatureReady(config) ? WRITE_PATH : undefined;
}
