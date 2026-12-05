import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import Placeholder from "@tiptap/extension-placeholder";
import {
  Bold,
  Heading2,
  Highlighter,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
} from "lucide-react";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Converts legacy plain-text note content into clean paragraph HTML on first open. */
export function plainTextToHtml(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.trim()) return "";
  return normalized
    .split("\n")
    .map((line) => (line.length > 0 ? `<p>${escapeHtml(line)}</p>` : "<p></p>"))
    .join("");
}

/** Counts visible non-whitespace characters across title and body. */
export function countNoteChars(title: string, text: string): number {
  return `${title}${text}`.replace(/\s+/g, "").length;
}

interface NoteRichEditorProps {
  noteId: string;
  contentHtml?: string;
  fallbackText: string;
  placeholder?: string;
  onEditorReady?: (editor: Editor | null) => void;
  onChange: (payload: { content: string; contentHtml: string }) => void;
  onBlur: () => void;
  onCtrlEnter?: () => void;
}

export function NoteRichEditor({
  noteId,
  contentHtml,
  fallbackText,
  placeholder = "开始记录想法（点右上角 Aa 排版，行首敲 # / - / 1. 自动转换）…",
  onEditorReady,
  onChange,
  onBlur,
  onCtrlEnter,
}: NoteRichEditorProps) {
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);
  const onCtrlEnterRef = useRef(onCtrlEnter);
  const lastNoteIdRef = useRef<string>(noteId);
  const lastSyncedHtmlRef = useRef<string>("");

  onChangeRef.current = onChange;
  onBlurRef.current = onBlur;
  onCtrlEnterRef.current = onCtrlEnter;

  const resolvedInitialHtml =
    contentHtml !== undefined ? contentHtml : plainTextToHtml(fallbackText);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        italic: false,
        strike: false,
        underline: false,
        blockquote: false,
        code: false,
        codeBlock: false,
        link: false,
      }),
      Highlight.configure({ multicolor: false }),
      Placeholder.configure({
        placeholder,
      }),
    ],
    content: resolvedInitialHtml,
    editorProps: {
      attributes: {
        class: "note-richtext-content",
        spellcheck: "false",
      },
      handleKeyDown: (_view, event) => {
        if (
          event.key === "Enter" &&
          (event.ctrlKey || event.metaKey) &&
          !event.isComposing
        ) {
          event.preventDefault();
          onCtrlEnterRef.current?.();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const plain = ed.getText({ blockSeparator: "\n" });
      const rawHtml = ed.getHTML();
      const hasHr = rawHtml.includes("<hr");
      const isEmpty = plain.trim().length === 0 && !hasHr;
      const cleanHtml = isEmpty ? "" : rawHtml;
      lastSyncedHtmlRef.current = cleanHtml;
      onChangeRef.current({
        content: isEmpty ? "" : plain,
        contentHtml: cleanHtml,
      });
    },
    onBlur: () => {
      onBlurRef.current();
    },
  });

  useEffect(() => {
    onEditorReady?.(editor);
    return () => {
      onEditorReady?.(null);
    };
  }, [editor, onEditorReady]);

  // Sync content cleanly when switching notes or receiving external cloud-sync updates
  useEffect(() => {
    if (!editor) return;
    const nextHtml =
      contentHtml !== undefined ? contentHtml : plainTextToHtml(fallbackText);
    const switchedNote = lastNoteIdRef.current !== noteId;

    if (switchedNote) {
      lastNoteIdRef.current = noteId;
      lastSyncedHtmlRef.current = nextHtml;
      editor.commands.setContent(nextHtml, { emitUpdate: false });
      return;
    }

    // Same note: only sync from outside when editor is not actively focused
    if (!editor.isFocused && nextHtml !== lastSyncedHtmlRef.current) {
      lastSyncedHtmlRef.current = nextHtml;
      editor.commands.setContent(nextHtml, { emitUpdate: false });
    }
  }, [editor, noteId, contentHtml, fallbackText]);

  return (
    <div
      className="note-richtext-wrap scroller"
      onMouseDown={(e) => {
        // Clicking empty bottom area below short content focuses editor cleanly
        if (e.target === e.currentTarget && editor) {
          e.preventDefault();
          editor.chain().focus("end").run();
        }
      }}
    >
      <EditorContent editor={editor} />
    </div>
  );
}

interface NoteFormatPopoverProps {
  editor: Editor | null;
  open: boolean;
  onClose: () => void;
}

/**
 * Apple Notes (macOS)-inspired compact frosted-glass formatting popover triggered by "Aa".
 * Preserves editor text selection via preventDefault on mousedown.
 */
export function NoteFormatPopover({ editor, open, onClose }: NoteFormatPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [, setTick] = useState(0);

  // Re-evaluate active marks/nodes whenever selection or content changes while open
  useEffect(() => {
    if (!editor || !open) return;
    const bump = () => setTick((n) => n + 1);
    editor.on("selectionUpdate", bump);
    editor.on("transaction", bump);
    return () => {
      editor.off("selectionUpdate", bump);
      editor.off("transaction", bump);
    };
  }, [editor, open]);

  // Dismiss on outside click or Escape
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (panelRef.current?.contains(target)) return;
      if (target.closest("[data-aa-trigger='true']")) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose]);

  if (!open || !editor) return null;

  const isHeading = editor.isActive("heading");
  const isBullet = editor.isActive("bulletList");
  const isOrdered = editor.isActive("orderedList");
  const isParagraph = !isHeading && !isBullet && !isOrdered;
  const isBold = editor.isActive("bold");
  const isHighlight = editor.isActive("highlight");

  const runCmd = (fn: () => void) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  };

  return (
    <div
      ref={panelRef}
      className="note-aa-popover"
      role="dialog"
      aria-label="排版样式"
      onMouseDown={(e) => e.preventDefault()}
    >
      {/* Row 1: Paragraph / Block styles */}
      <div className="note-aa-row">
        <button
          type="button"
          className={`note-aa-btn ${isParagraph ? "is-active" : ""}`}
          title="正文段落"
          onMouseDown={runCmd(() => {
            if (isHeading) editor.chain().focus().setParagraph().run();
            else if (isBullet) editor.chain().focus().toggleBulletList().run();
            else if (isOrdered) editor.chain().focus().toggleOrderedList().run();
            else editor.chain().focus().setParagraph().run();
          })}
        >
          <Pilcrow size={13} />
          <span>正文</span>
        </button>
        <button
          type="button"
          className={`note-aa-btn ${isHeading ? "is-active" : ""}`}
          title="小标题（行首输入 # 加空格）"
          onMouseDown={runCmd(() =>
            editor.chain().focus().toggleHeading({ level: 2 }).run()
          )}
        >
          <Heading2 size={13} />
          <span>小标题</span>
        </button>
        <button
          type="button"
          className={`note-aa-btn ${isBullet ? "is-active" : ""}`}
          title="圆点列表（行首输入 - 加空格）"
          onMouseDown={runCmd(() =>
            editor.chain().focus().toggleBulletList().run()
          )}
        >
          <List size={13} />
          <span>圆点</span>
        </button>
        <button
          type="button"
          className={`note-aa-btn ${isOrdered ? "is-active" : ""}`}
          title="数字列表（行首输入 1. 加空格）"
          onMouseDown={runCmd(() =>
            editor.chain().focus().toggleOrderedList().run()
          )}
        >
          <ListOrdered size={13} />
          <span>数字</span>
        </button>
      </div>

      {/* Row 2: Inline emphasis & divider */}
      <div className="note-aa-row note-aa-row-inline">
        <button
          type="button"
          className={`note-aa-btn ${isBold ? "is-active" : ""}`}
          title="加粗 (Ctrl+B)"
          onMouseDown={runCmd(() => editor.chain().focus().toggleBold().run())}
        >
          <Bold size={13} />
          <span>加粗</span>
        </button>
        <button
          type="button"
          className={`note-aa-btn is-highlight-btn ${isHighlight ? "is-active" : ""}`}
          title="荧光高亮"
          onMouseDown={runCmd(() =>
            editor.chain().focus().toggleHighlight().run()
          )}
        >
          <Highlighter size={13} />
          <span>高亮</span>
        </button>
        <button
          type="button"
          className="note-aa-btn"
          title="插入分隔线（行首输入 ---）"
          onMouseDown={runCmd(() =>
            editor.chain().focus().setHorizontalRule().run()
          )}
        >
          <Minus size={13} />
          <span>分隔线</span>
        </button>
      </div>

      <div className="note-aa-hint">
        快捷键：<code>Ctrl+B</code> 加粗 · 行首 <code># </code> 标题 · <code>- </code> 列表 · <code>---</code> 分隔线
      </div>
    </div>
  );
}
