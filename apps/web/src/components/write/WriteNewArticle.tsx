"use client";

import type { JSONContent } from "@tiptap/core";
import { useState } from "react";
import type { WriteCategory, WriteGuide, WriteProductChoice } from "@/lib/write/client-types";
import type { WriteLanguage } from "@/lib/write/language";
import { startNewGuide } from "@/lib/write/new-article";
import { WriteEditor } from "./WriteEditor";
import type { WriteChromeProps } from "./WriteWorkspace";

const BLANK_DOCUMENT: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

/**
 * 新しい記事（#927）：題も本文も空の書く画面が、すぐ開く。下書きは、最初に書いたときに作る（何も書かずに離れたら、何も残らない）。
 * 作ったら、URL をその記事のもの（`/write/<id>`）に置き換える：戻るで空の画面に戻らず、再読込でも同じ記事が開く。
 * 作成の送信は、開いたときに決めた記事 ID を冪等キーにして1回だけ（`createNewArticle`）。この ID はここで決める：サーバーが渡した値だと、
 * 戻るやキャッシュで同じ値の画面が2つでき、片方の作成がもう片方の記事と食い違う。
 */
export function WriteNewArticle({ chrome, subject, language, categories, products, experience, editPath = "/write", categoriesAvailable = true, productsAvailable = true }: {
  readonly chrome: WriteChromeProps;
  readonly subject: WriteGuide["subject"];
  /** はじめの言語。この持ち主が直前に書いた言語、無ければ日本語（切替で替えられる）。 */
  readonly language: WriteLanguage;
  readonly categories: readonly WriteCategory[];
  readonly products: readonly WriteProductChoice[];
  readonly experience: string | null;
  /** 作ったあとの記事の編集画面の URL の頭。 */
  readonly editPath?: string;
  readonly categoriesAvailable?: boolean;
  readonly productsAvailable?: boolean;
}) {
  const [guide] = useState(() => startNewGuide({ subject, language, products, experience }));
  const query = experience ? `?experience=${encodeURIComponent(experience)}` : "";
  return <WriteEditor
    guide={guide}
    categories={categories}
    products={products}
    assets={[]}
    initialDocument={BLANK_DOCUMENT}
    chrome={chrome}
    categoriesAvailable={categoriesAvailable}
    productsAvailable={productsAvailable}
    onCreated={(created) => window.history.replaceState(null, "", `${editPath}/${encodeURIComponent(created.id)}${query}`)}
  />;
}
