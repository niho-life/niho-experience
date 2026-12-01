import { Extension, inputRulesPlugin, textblockTypeInputRule, type Editor } from "@tiptap/core";

/** 太字と斜体は、同じ文字に重ねられる（#923。保存する Markdown が `***…***` で持つ）。 */
export function toggleTextMark(editor: Editor, mark: "bold" | "italic"): boolean {
  const chain = editor.chain().focus();
  return (mark === "bold" ? chain.toggleBold() : chain.toggleItalic()).run();
}

/**
 * Shift+Enter。段落の中の改行は、保存する Markdown が持たない（行をつなげて、空白ひとつで読む）ので、Enter と同じく段落を分ける。
 * 表のセルは段落をひとつしか持てないので、何もしない（キーを黙って捨てず、書き込めない形にもしない）。
 */
function splitOnShiftEnter(editor: Editor): boolean {
  if (editor.isActive("tableCell") || editor.isActive("tableHeader")) return true;
  return editor.isActive("listItem") ? editor.commands.splitListItem("listItem") : editor.commands.splitBlock();
}

export function writeKeyboardShortcuts(editor: Editor) {
  return {
    "Mod-b": () => toggleTextMark(editor, "bold"),
    "Mod-B": () => toggleTextMark(editor, "bold"),
    "Mod-i": () => toggleTextMark(editor, "italic"),
    "Mod-I": () => toggleTextMark(editor, "italic"),
    "Shift-Enter": () => splitOnShiftEnter(editor),
  };
}

export const WriteKeyboard = Extension.create({
  name: "writeKeyboard",
  priority: 1_000,
  addKeyboardShortcuts() { return writeKeyboardShortcuts(this.editor); },
  addProseMirrorPlugins() {
    const heading = this.editor.schema.nodes.heading;
    return heading ? [inputRulesPlugin({ editor: this.editor, rules: [textblockTypeInputRule({
      find: /^(#{2,3})\s$/,
      type: heading,
      getAttributes: (match) => ({ level: match[1]?.length }),
    })] })] : [];
  },
});
