import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WriteConflictDialog } from "./WriteDialogs";

const latest = { title: "Server latest", updatedAtUtc: "2026-11-08T01:00:00.000Z" };
const render = (props: Partial<Parameters<typeof WriteConflictDialog>[0]> = {}) =>
  renderToStaticMarkup(createElement(WriteConflictDialog, { choice: "keep-mine", latest, onConfirm: () => {}, onClose: () => {}, ...props }));

describe("競合のあとの確認（#870）", () => {
  it("自分の入力を残すとき、別の画面の題名と時刻、置き換わることを言う", () => {
    const html = render();
    expect(html).toContain("「Server latest」");
    expect(html).toContain("このタブの入力に置き換わります");
    expect(html).not.toContain("公開済みのものを使います");
  });

  it("最新に合わせた項目があれば、何を合わせたかを言う（例：記事のURL）", () => {
    expect(render({ adopted: ["記事のURL"] })).toContain("記事のURLは、公開済みのものを使います。");
  });

  it("最新にするときは、このタブの入力が消えることを言う", () => {
    const html = render({ choice: "use-latest" });
    expect(html).toContain("このタブの入力は消えます");
    expect(html).not.toContain("公開済みのものを使います");
  });
});
