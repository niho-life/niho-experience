import { describe, expect, it } from "vitest";
import { WRITE_PATH, writeEntryPath, writeEntryRoleAllowed, writeFeatureReady } from "./entry";

describe("記事の入口の判定（#870）", () => {
  it("http の接続で、公開サイトが同じ DB を読んでいないうちは準備中（`/write` の 503 と同じ判定）", () => {
    expect(writeFeatureReady({ apiMode: "http", guidePublicSource: "static" })).toBe(false);
    expect(writeFeatureReady({ apiMode: "http", guidePublicSource: "database" })).toBe(true);
  });

  it("mock の接続は、記事を試せる状態として扱う", () => {
    expect(writeFeatureReady({ apiMode: "mock", guidePublicSource: "static" })).toBe(true);
  });

  it("準備中なら入口の行き先を渡さない。PC もスマホも、同じ値を見る", () => {
    expect(writeEntryPath({ apiMode: "http", guidePublicSource: "static" })).toBeUndefined();
    expect(writeEntryPath({ apiMode: "http", guidePublicSource: "database" })).toBe(WRITE_PATH);
  });

  it("入口を出せる役割はオーナーだけ", () => {
    expect(writeEntryRoleAllowed("OWNER")).toBe(true);
    for (const role of ["COHOST", "EDITOR", "VIEWER", null, undefined]) expect(writeEntryRoleAllowed(role)).toBe(false);
  });
});
