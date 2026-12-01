import { Extension, Node } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import type { WriteTableAlign } from "@/lib/write/document";

/**
 * 本文の編集器に足す型（#923）。本文の Markdown（lib/write/document.ts）が持つものと、1対1で対応する:
 * 表（`table`）・囲み（`guideNote`、`:::note`）・確認の印（`guideConfirm`、`[CONFIRM: …]`）。
 */

const align = {
  default: null as WriteTableAlign,
  parseHTML: (element: HTMLElement) => {
    const value = element.getAttribute("data-align");
    return value === "left" || value === "center" || value === "right" ? value : null;
  },
  renderHTML: (attributes: Record<string, unknown>) => (attributes.align ? { "data-align": String(attributes.align) } : {}),
};

/** 1行目は見出し、先頭の列は行の見出し。セルは文字だけ（段落ひとつ）。結合・幅の指定はない。 */
export const WriteTableHeader = TableHeader.extend({
  content: "paragraph",
  addAttributes() { return { ...this.parent?.(), align }; },
});
export const WriteTableCell = TableCell.extend({
  content: "paragraph",
  addAttributes() { return { ...this.parent?.(), align }; },
});
/** 幅の狭い画面では、表だけが横に動く（`.tableWrapper`）。列の最小の幅は、公開ページと同じ 8rem（128px）。 */
export const WriteTable = Table.configure({ renderWrapper: true, resizable: false, allowTableNodeSelection: false, cellMinWidth: 128 });
export { TableRow as WriteTableRow };

/** 囲み。中は、文章と箇条書きだけ（見出し・写真・表・囲みは入らない）。 */
export const GuideNote = Node.create({
  name: "guideNote",
  group: "block",
  content: "(paragraph | bulletList | orderedList)+",
  defining: true,
  parseHTML() { return [{ tag: "div[data-guide-note]" }]; },
  renderHTML() { return ["div", { class: "write-note", "data-guide-note": "", role: "note" }, 0]; },
});

/** 本文の中の印（`[CONFIRM: 確かめること]`）。下書きでは印として見え、公開のときには残せない。文字は、この印の中では直せない（選んで、直すか外す）。 */
export const GuideConfirm = Node.create({
  name: "guideConfirm",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() { return { value: { default: "" } }; },
  parseHTML() {
    return [{ tag: "span[data-guide-confirm]", getAttrs: (element) => ({ value: (element as HTMLElement).getAttribute("data-guide-confirm") ?? "" }) }];
  },
  renderHTML({ node }) {
    const value = String(node.attrs.value ?? "");
    return ["span", { class: "write-confirm", "data-guide-confirm": value }, `要確認：${value}`];
  },
});

/**
 * 表・囲み・写真で本文が終わっていると、そのあとに文章を足す場所がなくなる。利用者が文書を変えたときに限り、空の段落を終わりに足す
 * （開いただけでは足さない。空の段落は、Markdown には出ない）。
 */
export const WriteTrailingParagraph = Extension.create({
  name: "writeTrailingParagraph",
  addProseMirrorPlugins() {
    return [new Plugin({
      appendTransaction: (transactions, _before, state) => {
        if (!transactions.some((transaction) => transaction.docChanged)) return null;
        const last = state.doc.lastChild;
        const paragraph = state.schema.nodes.paragraph;
        if (!last || !paragraph || last.type === paragraph) return null;
        return state.tr.insert(state.doc.content.size, paragraph.create());
      },
    })];
  },
});
