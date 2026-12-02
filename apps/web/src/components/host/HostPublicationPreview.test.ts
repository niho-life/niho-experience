import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/host/api-path", () => ({ hostApiPath: (path: string) => path }));

import { STILL_PARTS } from "./HostPublicationPreview";

describe("ホストの編集の右側のプレビュー（#840）は、旅行者のページを数えない（#945）", () => {
  it("計測（Metrics）と旧い計測（TrackView）を、何もしない部品に替えている", () => {
    expect(Object.keys(STILL_PARTS)).toEqual(expect.arrayContaining(["Metrics", "TrackView"]));
    const Metrics = STILL_PARTS.Metrics as ComponentType<{ slug: string; locale: "en" | "ja" }>;
    const TrackView = STILL_PARTS.TrackView as unknown as ComponentType<Record<string, unknown>>;
    expect(renderToStaticMarkup(createElement(Metrics, { slug: "tea-walk", locale: "ja" }))).toBe("");
    expect(renderToStaticMarkup(createElement(TrackView, { event: "experience_view", props: { experience: "tea-walk" } }))).toBe("");
  });
});
