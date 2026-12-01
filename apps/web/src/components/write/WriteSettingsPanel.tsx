"use client";

import { useEffect, useRef, type ReactNode, type Ref } from "react";
import type { WriteCategory, WriteDraft, WriteProductChoice } from "@/lib/write/client-types";
import { useIsNarrow } from "./use-narrow";

type ProductLink = WriteDraft["draftProductLinks"][number];

/**
 * 右の列（#925）：カバー写真 → カテゴリー → 短い紹介 → 著者 → 関連する体験 → 記事の URL（最初の公開の前だけ）。
 * 開閉（details）はせず、線と余白で分ける。PC は右だけで巻く。狭い画面（1列）では、下から出る1枚になる（順番は同じ）。
 */
export function WriteSettingsPanel({
  open, onClose, busy, cover, draft, categories, categoriesAvailable, categoryRef, onCategory, onDescription, descriptionRef,
  author, authorRef, authorInvalid, onAuthor, products, productsAvailable, onToggleProduct, unavailableLinks, onRemoveLink, relatedRef,
  slugEditable, slugRef, onSlug,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly busy: boolean;
  /** カバー写真の欄（写真を選ぶ・説明・入れ替える）。中身は `WriteCoverField`。 */
  readonly cover: ReactNode;
  readonly draft: WriteDraft;
  readonly categories: readonly WriteCategory[];
  readonly categoriesAvailable: boolean;
  readonly categoryRef: Ref<HTMLSelectElement>;
  readonly onCategory: (slug: string | undefined) => void;
  readonly onDescription: (value: string) => void;
  readonly descriptionRef: Ref<HTMLTextAreaElement>;
  readonly author: { readonly name: string; readonly role: string; readonly bio: string };
  readonly authorRef: Ref<HTMLInputElement>;
  readonly authorInvalid: boolean;
  readonly onAuthor: (field: "name" | "role" | "bio", value: string) => void;
  readonly products: readonly WriteProductChoice[];
  readonly productsAvailable: boolean;
  readonly onToggleProduct: (product: WriteProductChoice, selected: boolean) => void;
  readonly unavailableLinks: readonly ProductLink[];
  readonly onRemoveLink: (link: ProductLink) => void;
  readonly relatedRef: Ref<HTMLElement>;
  /** 最初の公開の前だけ、記事の URL を直せる。 */
  readonly slugEditable: boolean;
  readonly slugRef: Ref<HTMLInputElement>;
  readonly onSlug: (value: string) => void;
}) {
  const narrow = useIsNarrow();
  const sheet = narrow && open;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!sheet) return;
    heading.current?.focus();
  }, [sheet]);
  useEffect(() => {
    if (!sheet) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sheet, onClose]);
  const selected = (link: ProductLink) => draft.draftProductLinks.some((current) => current.productId === link.productId && current.providerId === link.providerId);
  return (
    <>
      {sheet ? <div className="write-sheet-backdrop" onClick={onClose} aria-hidden="true" /> : null}
      <aside id="write-settings" className="write-side" data-sheet={sheet ? "open" : "closed"} aria-labelledby="write-settings-title" {...(sheet ? { role: "dialog", "aria-modal": true } : {})}>
        <div className="write-side-head">
          <h2 id="write-settings-title" ref={heading} tabIndex={-1}>記事の設定</h2>
          <button type="button" className="write-side-close" onClick={onClose}>閉じる</button>
        </div>
        <fieldset disabled={busy} className="write-side-fields">
          <legend className="sr-only">記事の設定項目</legend>
          <section className="write-side-section" aria-labelledby="write-side-cover">
            <h3 id="write-side-cover">カバー写真</h3>
            {cover}
          </section>

          <section className="write-side-section">
            <label htmlFor="write-category" className="write-side-label">カテゴリー</label>
            <select ref={categoryRef} id="write-category" disabled={!categoriesAvailable} value={draft.categorySlug ?? ""} onChange={(event) => onCategory(event.target.value || undefined)}>
              <option value="">選んでください</option>
              {!categoriesAvailable && draft.categorySlug ? <option value={draft.categorySlug}>{draft.categorySlug}</option> : null}
              {categories.map((category) => <option key={category.slug} value={category.slug}>{category.labelJa} / {category.labelEn}</option>)}
            </select>
            {!categoriesAvailable ? <p className="write-help">カテゴリーを読み込めないため変更できません。</p> : null}
          </section>

          <section className="write-side-section">
            <label htmlFor="write-description" className="write-side-label">短い紹介（任意）</label>
            <textarea ref={descriptionRef} id="write-description" value={draft.description} maxLength={160} rows={3} onChange={(event) => onDescription(event.target.value)} />
            <p className="write-help">一覧と検索に出ます。空なら、本文のはじめを使います。</p>
          </section>

          <section className="write-side-section" aria-labelledby="write-side-author">
            <h3 id="write-side-author">著者</h3>
            <p className="write-help">非公開のログインメールは使いません。読者に見せる情報だけを入力してください。</p>
            <label>名前<input ref={authorRef} maxLength={120} value={author.name} onChange={(event) => onAuthor("name", event.target.value)} /></label>
            <label>肩書き<input maxLength={160} value={author.role} onChange={(event) => onAuthor("role", event.target.value)} /></label>
            <label>紹介<textarea maxLength={500} rows={3} value={author.bio} onChange={(event) => onAuthor("bio", event.target.value)} /></label>
            {authorInvalid ? <p className="write-error" role="alert">著者の3項目をすべて入力すると保存します。入力はこのタブに残っています。</p> : null}
          </section>

          <section ref={relatedRef} className="write-side-section" aria-labelledby="write-side-related" tabIndex={-1}>
            <h3 id="write-side-related">関連する体験</h3>
            {unavailableLinks.length ? <div className="write-help"><p>{productsAvailable ? "公開中の一覧または現在の権限で確認できない関連体験があります。" : "関連する体験を読み込めていません。保存済みの関連付けは解除できます。"}本文を保存できるよう、必要に応じて解除してください。</p>{unavailableLinks.map((link) => <p key={`${link.providerId}:${link.productId}`}><span>利用できない関連体験</span> <button type="button" onClick={() => onRemoveLink(link)}>関連を解除</button></p>)}</div> : null}
            {!productsAvailable ? <p className="write-help">新しい関連体験を読み込めないため追加できません。</p> : products.length ? products.map((product) => {
              const link = { providerId: product.providerId, productId: product.id };
              const checked = selected(link);
              return <label key={`${product.providerId}:${product.id}`} className="write-check"><input type="checkbox" checked={checked} disabled={!checked && draft.draftProductLinks.length >= 3} onChange={(event) => onToggleProduct(product, event.target.checked)} />{product.title}</label>;
            }) : <p className="write-help">関連付けられる公開中の体験はありません。記事だけでも公開できます。</p>}
          </section>

          {slugEditable ? (
            <section className="write-side-section">
              <label htmlFor="write-slug" className="write-side-label">記事の URL</label>
              <input ref={slugRef} id="write-slug" value={draft.slug} maxLength={160} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" onChange={(event) => onSlug(event.target.value.toLowerCase())} />
              <p className="write-help">最初に公開すると、変えられなくなります。</p>
            </section>
          ) : null}
        </fieldset>
      </aside>
    </>
  );
}
