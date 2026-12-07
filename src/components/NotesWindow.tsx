import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Editor } from "@tiptap/react";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  Filter,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  Plus,
  Settings,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import {
  broadcastReplayTour,
  openExternalUrl,
  startWindowDragging,
  subscribeReplayTour,
} from "../api/bridge";
import { useBbnoteStore } from "../hooks/useBbnoteStore";
import { useUndoToast } from "../hooks/useUndoToast";
import { NOTE_COLORS, type NoteItem } from "../types/bbnote";
import { formatDisplayDateTime, generateId } from "../utils/date";
import { extractUrls } from "../utils/url";
import { SettingsDialog } from "./SettingsDialog";
import { RoofSnowBank, SnowOverlay } from "./SnowOverlay";
import { TopResizeHandles } from "./TopResizeHandles";
import {
  FeatureTour,
  resetAllWindowTours,
  type TourStep,
} from "./FeatureTour";
import { UndoToast } from "./UndoToast";
import { AutoGrowTitle } from "./AutoGrowTitle";
import {
  countNoteChars,
  NoteFormatPopover,
  NoteRichEditor,
} from "./NoteRichEditor";

async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to textarea fallback
  }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function buildCopyableNoteText(note: NoteItem): string {
  const title = note.title.trim();
  const body = note.content.trim();
  if (title && body) return `${title}\n${body}`;
  return title || body;
}

const NOTES_TOUR_STEPS: TourStep[] = [
  {
    id: "notes-notepad",
    targetSelector: "[data-tour='notes-expand-btn']",
    title: "便签升级为桌面小记事本",
    description:
      "点这里可一键展开「左列表 + 右编辑」双栏模式；编辑页右上角新增 Aa 排版浮层（标题/加粗/高亮/列表），悬停卡片可一键复制纯文本。",
    placement: "bottom",
  },
];

export function NotesWindow() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tourReplayNonce, setTourReplayNonce] = useState(0);

  const {
    data,
    windowState,
    dataDir,
    isCustomDataDir,
    autostartEnabled,
    loading,
    initError,
    retryInit,
    updateData,
    flushPendingSave,
    toggleLock,
    toggleAlwaysOnTop,
    toggleWindowVisible,
    setNotesExpanded,
    updateDataDir,
    updateAutostart,
    exportBackup,
    importBackup,
    resetPositions,
  } = useBbnoteStore();

  const {
    toast: undoToast,
    pushUndo,
    triggerUndo,
    dismissUndo,
    pauseUndoTimer,
    resumeUndoTimer,
  } = useUndoToast(5000);

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [newTagDraft, setNewTagDraft] = useState("");
  const [aaPopoverOpen, setAaPopoverOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [listPaneWidth, setListPaneWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("bbnote.notesListWidth"));
      if (Number.isFinite(saved) && saved >= 165 && saved <= 360) return saved;
    } catch {
      // ignore storage errors
    }
    return 220;
  });
  const [isResizingPane, setIsResizingPane] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  const locked = windowState?.notesLocked ?? false;
  const alwaysOnTop = windowState?.notesAlwaysOnTop ?? false;
  const notesExpanded = windowState?.notesExpanded ?? false;

  const handleEditorReady = useCallback((ed: Editor | null) => {
    editorRef.current = ed;
  }, []);

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if (locked || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea, [popover], dialog")) return;
    startWindowDragging();
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void subscribeReplayTour(() => setTourReplayNonce((n) => n + 1)).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  const handleReplayTour = useCallback(() => {
    resetAllWindowTours();
    void broadcastReplayTour();
  }, []);

  const allTags = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>();
    for (const note of data.notes) {
      for (const tag of note.tags) {
        if (tag.trim()) set.add(tag.trim());
      }
    }
    return Array.from(set);
  }, [data]);

  // Clear orphaned tag filter if the last note with that tag was deleted
  useEffect(() => {
    if (selectedTag && !allTags.includes(selectedTag)) {
      setSelectedTag(null);
    }
  }, [selectedTag, allTags]);

  const filteredNotes = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    const list = data.notes.filter((note) => {
      if (selectedTag && !note.tags.includes(selectedTag)) return false;
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.content.toLowerCase().includes(q) ||
        note.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    return [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [data, searchQuery, selectedTag]);

  const activeNote: NoteItem | null = useMemo(() => {
    if (!data || !editingNoteId) return null;
    return data.notes.find((n) => n.id === editingNoteId) ?? null;
  }, [data, editingNoteId]);

  // In dual-pane mode, auto-select the top visible note if nothing is currently selected
  useEffect(() => {
    if (notesExpanded && !activeNote && filteredNotes.length > 0) {
      setEditingNoteId(filteredNotes[0].id);
    }
  }, [notesExpanded, activeNote, filteredNotes]);

  const detectedUrls = useMemo(() => {
    if (!activeNote) return [];
    return extractUrls(`${activeNote.title}\n${activeNote.content}`);
  }, [activeNote]);

  const restoreNoteSnapshot = useCallback(
    (previousNote: NoteItem, previousIndex: number) => {
      updateData((prev) => {
        if (prev.notes.some((n) => n.id === previousNote.id)) {
          return {
            ...prev,
            notes: prev.notes.map((n) => (n.id === previousNote.id ? previousNote : n)),
          };
        }
        const next = [...prev.notes];
        const insertAt = Math.max(0, Math.min(previousIndex, next.length));
        next.splice(insertAt, 0, previousNote);
        return { ...prev, notes: next };
      });
    },
    [updateData]
  );

  const handleUpdateNote = useCallback(
    (id: string, patch: Partial<NoteItem>, debounceMs = 0) => {
      const now = formatDisplayDateTime();
      updateData(
        (prev) => ({
          ...prev,
          notes: prev.notes.map((n) =>
            n.id === id ? { ...n, ...patch, updatedAt: now } : n
          ),
        }),
        debounceMs > 0 ? { debounceMs } : undefined
      );
    },
    [updateData]
  );

  const handleDeleteNote = useCallback(
    (id: string, silent = false) => {
      const currentData = dataRef.current;
      const prevIndex = currentData?.notes.findIndex((n) => n.id === id) ?? -1;
      const prevNote = prevIndex >= 0 ? currentData?.notes[prevIndex] : undefined;

      updateData((prev) => ({
        ...prev,
        notes: prev.notes.filter((n) => n.id !== id),
      }));
      if (editingNoteId === id) {
        setEditingNoteId(null);
        setAaPopoverOpen(false);
      }

      if (!silent && prevNote) {
        const rawTitle =
          prevNote.title.trim() ||
          prevNote.content.trim().split(/\r?\n/)[0]?.trim() ||
          "无标题便签";
        const shortTitle = rawTitle.length > 14 ? `${rawTitle.slice(0, 14)}…` : rawTitle;
        pushUndo(`已删除「${shortTitle}」`, () => restoreNoteSnapshot(prevNote, prevIndex));
      }
    },
    [editingNoteId, pushUndo, restoreNoteSnapshot, updateData]
  );

  const cleanupBlankActiveNote = useCallback(() => {
    flushPendingSave();
    if (activeNote) {
      const hasHr = Boolean(activeNote.contentHtml?.includes("<hr"));
      const isBlankContent = !activeNote.title.trim() && !activeNote.content.trim() && !hasHr;
      if (isBlankContent) {
        handleDeleteNote(activeNote.id, true);
      }
    }
  }, [activeNote, flushPendingSave, handleDeleteNote]);

  const handleSelectNote = useCallback(
    (id: string) => {
      if (editingNoteId === id) return;
      cleanupBlankActiveNote();
      setAaPopoverOpen(false);
      setNewTagDraft("");
      setEditingNoteId(id);
    },
    [cleanupBlankActiveNote, editingNoteId]
  );

  const handleCreateNote = useCallback(() => {
    cleanupBlankActiveNote();
    const now = formatDisplayDateTime();
    const created: NoteItem = {
      id: generateId("note"),
      title: "",
      content: "",
      contentHtml: "",
      tags: selectedTag ? [selectedTag] : [],
      pinned: false,
      createdAt: now,
      updatedAt: now,
    };
    updateData((prev) => ({
      ...prev,
      notes: [created, ...prev.notes],
    }));
    setAaPopoverOpen(false);
    setEditingNoteId(created.id);
    setNewTagDraft("");
  }, [cleanupBlankActiveNote, selectedTag, updateData]);

  const handleCloseEditor = useCallback(() => {
    cleanupBlankActiveNote();
    setAaPopoverOpen(false);
    if (!notesExpanded) {
      setEditingNoteId(null);
    }
    setNewTagDraft("");
  }, [cleanupBlankActiveNote, notesExpanded]);

  const handleCopyNote = useCallback(async (note: NoteItem) => {
    const text = buildCopyableNoteText(note);
    if (!text) return;
    const ok = await copyPlainText(text);
    if (ok) {
      setCopiedId(note.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((cur) => (cur === note.id ? null : cur));
        copyTimerRef.current = null;
      }, 1500);
    }
  }, []);

  const handleToggleDualPane = useCallback(() => {
    flushPendingSave();
    const next = !notesExpanded;
    if (next && !editingNoteId && filteredNotes.length > 0) {
      setEditingNoteId(filteredNotes[0].id);
    }
    void setNotesExpanded(next);
  }, [editingNoteId, filteredNotes, flushPendingSave, notesExpanded, setNotesExpanded]);

  const startPaneResize = useCallback(
    (startEvent: React.PointerEvent<HTMLDivElement>) => {
      if (startEvent.button !== 0 || !notesExpanded) return;
      startEvent.preventDefault();
      const startX = startEvent.clientX;
      const startWidth = listPaneWidth;
      let latestWidth = startWidth;
      setIsResizingPane(true);
      document.body.classList.add("is-bbnote-resizing");

      const onMove = (ev: PointerEvent) => {
        const containerW = bodyRef.current?.clientWidth || window.innerWidth;
        const maxAllowed = Math.max(180, Math.min(containerW - 240, Math.round(containerW * 0.48)));
        const nextW = Math.round(Math.max(165, Math.min(maxAllowed, startWidth + (ev.clientX - startX))));
        latestWidth = nextW;
        setListPaneWidth(nextW);
      };

      const finish = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        document.body.classList.remove("is-bbnote-resizing");
        setIsResizingPane(false);
        try {
          localStorage.setItem("bbnote.notesListWidth", String(latestWidth));
        } catch {
          // ignore storage errors
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [listPaneWidth, notesExpanded]
  );

  // In-window keyboard shortcuts (Ctrl+N new note, Ctrl+F search, Esc back/clear)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && !e.shiftKey && !e.altKey && key === "n") {
        e.preventDefault();
        handleCreateNote();
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && key === "f") {
        e.preventDefault();
        if (!notesExpanded && editingNoteId) handleCloseEditor();
        setShowFilterBar(true);
        setTimeout(() => searchInputRef.current?.focus(), 20);
        return;
      }

      if (e.key === "Escape") {
        if (aaPopoverOpen) {
          e.preventDefault();
          setAaPopoverOpen(false);
        } else if (!notesExpanded && editingNoteId) {
          e.preventDefault();
          handleCloseEditor();
        } else if (showFilterBar || searchQuery || selectedTag) {
          e.preventDefault();
          setSearchQuery("");
          setSelectedTag(null);
          setShowFilterBar(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    aaPopoverOpen,
    editingNoteId,
    handleCloseEditor,
    handleCreateNote,
    notesExpanded,
    searchQuery,
    selectedTag,
    showFilterBar,
  ]);

  const handleAddTag = (note: NoteItem) => {
    const tag = newTagDraft.trim().replace(/^#/, "");
    if (!tag) return;
    if (!note.tags.includes(tag)) {
      handleUpdateNote(note.id, { tags: [...note.tags, tag] });
    }
    setNewTagDraft("");
  };

  const handleRemoveTag = (note: NoteItem, tagToRemove: string) => {
    handleUpdateNote(note.id, {
      tags: note.tags.filter((t) => t !== tagToRemove),
    });
  };

  if (loading || !data || !windowState) {
    return (
      <div className="widget-shell" style={{ alignItems: "center", justifyContent: "center", gap: 10 }}>
        {initError ? (
          <>
            <div className="todo-empty" style={{ padding: "8px 16px" }}>
              便签初始化失败：{initError}
            </div>
            <button type="button" className="todo-confirm-btn" onClick={retryInit}>
              重新加载
            </button>
          </>
        ) : (
          <div className="todo-empty">正在加载便签…</div>
        )}
      </div>
    );
  }

  const hasFilter = Boolean(selectedTag || searchQuery.trim());
  const snowEnabled = data.settings.snowEffect !== false;

  const renderNotesList = () => (
    <>
      {(showFilterBar || hasFilter) && (
        <div className="notes-filter-bar">
          <input
            ref={searchInputRef}
            className="notes-search-input"
            type="search"
            value={searchQuery}
            placeholder="搜索标题、正文或标签…"
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {allTags.length > 0 && (
            <div className="notes-active-tags">
              <button
                type="button"
                className={`tag-pill is-clickable ${selectedTag === null ? "is-selected" : ""}`}
                onClick={() => setSelectedTag(null)}
              >
                全部
              </button>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`tag-pill is-clickable ${selectedTag === tag ? "is-selected" : ""}`}
                  onClick={() => setSelectedTag((cur) => (cur === tag ? null : tag))}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div
        className="notes-list scroller"
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest(".note-card, button, input, textarea, a")) {
            return;
          }
          handleCreateNote();
        }}
      >
        {filteredNotes.length === 0 ? (
          <div className="todo-empty">
            {hasFilter
              ? "没有匹配的便签，试试清除筛选条件"
              : "暂无便签，点击右上角「+」新建第一篇记事"}
          </div>
        ) : (
          filteredNotes.map((note) => {
            const displayTitle =
              note.title.trim() ||
              note.content.trim().split("\n")[0]?.slice(0, 32) ||
              "无标题便签";
            const previewText = note.content.trim();
            const isSelected = notesExpanded && activeNote?.id === note.id;
            const isCopied = copiedId === note.id;
            return (
              <article
                key={note.id}
                className={`note-card ${note.color ? "has-accent" : ""} ${
                  isSelected ? "is-selected" : ""
                }`}
                style={
                  note.color
                    ? ({ "--note-accent": note.color } as CSSProperties)
                    : undefined
                }
                onClick={() => handleSelectNote(note.id)}
              >
                <div className="note-card-head">
                  <span
                    className={`todo-dot ${note.pinned ? "is-pinned" : ""}`}
                    style={
                      !note.pinned && note.color
                        ? { backgroundColor: note.color, opacity: 0.85 }
                        : undefined
                    }
                  />
                  <span className="note-card-title">{displayTitle}</span>

                  <div
                    className="note-card-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className={`note-card-action-btn ${isCopied ? "is-copied" : ""}`}
                      title={isCopied ? "已复制纯文本" : "复制纯文本"}
                      aria-label="复制便签正文"
                      onClick={() => void handleCopyNote(note)}
                    >
                      {isCopied ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                    <button
                      type="button"
                      className={`note-card-action-btn ${note.pinned ? "is-active" : ""}`}
                      title={note.pinned ? "取消置顶" : "置顶"}
                      aria-label="切换便签置顶"
                      onClick={() => handleUpdateNote(note.id, { pinned: !note.pinned })}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      className="note-card-action-btn is-danger"
                      title="删除便签"
                      aria-label="删除便签"
                      onClick={() => handleDeleteNote(note.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {previewText && <p className="note-card-preview">{previewText}</p>}

                {note.tags.length > 0 && (
                  <div className="note-card-tags">
                    {note.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className={`tag-pill is-clickable ${
                          selectedTag === tag ? "is-selected" : ""
                        }`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTag((cur) => (cur === tag ? null : tag));
                        }}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                )}

                <div className="note-card-time">{note.updatedAt}</div>
              </article>
            );
          })
        )}
      </div>
    </>
  );

  const renderNoteEditor = () => {
    if (!activeNote) {
      return (
        <section
          className="note-editor note-editor-empty"
          aria-label="编辑便签"
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest("button")) return;
            handleCreateNote();
          }}
        >
          <div className="todo-empty" style={{ marginBottom: 10 }}>
            选择左侧一篇记事，或新建一篇开始记录
          </div>
          <button
            type="button"
            className="todo-confirm-btn"
            onClick={handleCreateNote}
          >
            <Plus size={13} />
            <span>新建便签</span>
          </button>
        </section>
      );
    }

    const charCount = countNoteChars(activeNote.title, activeNote.content);
    const isCopied = copiedId === activeNote.id;

    return (
      <section className="note-editor" aria-label="编辑便签">
        <div className="note-editor-bar">
          {!notesExpanded ? (
            <button type="button" className="back-btn" onClick={handleCloseEditor}>
              <ArrowLeft size={14} />
              <span>返回列表</span>
            </button>
          ) : (
            <div className="note-editor-bar-meta">
              {activeNote.color && (
                <span
                  className="note-bar-accent-dot"
                  style={{ backgroundColor: activeNote.color }}
                />
              )}
              <span className="note-bar-status-text">
                {activeNote.pinned ? "已置顶" : "记事本"}
              </span>
            </div>
          )}

          <div className="header-actions note-editor-tools">
            <button
              type="button"
              data-aa-trigger="true"
              className={`note-aa-trigger-btn ${aaPopoverOpen ? "is-active" : ""}`}
              title="排版样式（标题 / 加粗 / 高亮 / 列表 / 分隔线）"
              aria-label="打开排版样式面板"
              aria-expanded={aaPopoverOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setAaPopoverOpen((v) => !v)}
            >
              Aa
            </button>
            <button
              type="button"
              className={`icon-btn ${isCopied ? "is-copied-icon" : ""}`}
              title={isCopied ? "已复制纯文本" : "复制纯文本"}
              aria-label="复制便签正文"
              onClick={() => void handleCopyNote(activeNote)}
            >
              {isCopied ? <Check size={14} /> : <Copy size={13} />}
            </button>
            <button
              type="button"
              className={`icon-btn ${activeNote.pinned ? "is-active" : ""}`}
              title={activeNote.pinned ? "取消置顶" : "置顶该便签"}
              aria-label="切换便签置顶"
              onClick={() => handleUpdateNote(activeNote.id, { pinned: !activeNote.pinned })}
            >
              <ArrowUp size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="删除便签"
              aria-label="删除便签"
              style={{ color: "#fca5a5" }}
              onClick={() => handleDeleteNote(activeNote.id)}
            >
              <Trash2 size={14} />
            </button>

            <NoteFormatPopover
              editor={editorRef.current}
              open={aaPopoverOpen}
              onClose={() => setAaPopoverOpen(false)}
            />
          </div>
        </div>

        <AutoGrowTitle
          key={activeNote.id}
          className="note-title-input"
          value={activeNote.title}
          placeholder="输入标题…"
          autoFocus={!activeNote.title && !activeNote.content}
          onChangeValue={(title) => handleUpdateNote(activeNote.id, { title }, 180)}
          onEnter={() => {
            editorRef.current?.commands.focus("start");
          }}
          onBlur={flushPendingSave}
        />

        <NoteRichEditor
          noteId={activeNote.id}
          contentHtml={activeNote.contentHtml}
          fallbackText={activeNote.content}
          onEditorReady={handleEditorReady}
          onChange={({ content, contentHtml }) =>
            handleUpdateNote(activeNote.id, { content, contentHtml }, 180)
          }
          onBlur={flushPendingSave}
          onCtrlEnter={notesExpanded ? flushPendingSave : handleCloseEditor}
        />

        {detectedUrls.length > 0 && (
          <div className="note-links-strip">
            {detectedUrls.map((url) => (
              <button
                key={url}
                type="button"
                className="detected-link-btn"
                title={`打开链接: ${url}`}
                onClick={() => openExternalUrl(url)}
              >
                <ExternalLink size={11} />
                <span>{url.replace(/^https?:\/\//, "")}</span>
              </button>
            ))}
          </div>
        )}

        <div className="note-tag-editor">
          {activeNote.tags.map((tag) => (
            <span key={tag} className="tag-pill">
              <span>{tag}</span>
              <button
                type="button"
                aria-label={`移除标签 ${tag}`}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "inherit",
                  padding: 0,
                  cursor: "pointer",
                  display: "inline-flex",
                }}
                onClick={() => handleRemoveTag(activeNote, tag)}
              >
                <X size={11} />
              </button>
            </span>
          ))}
          <input
            className="tag-input-inline"
            type="text"
            value={newTagDraft}
            placeholder="+ 添加标签"
            onChange={(e) => setNewTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === ",") && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleAddTag(activeNote);
              }
            }}
            onBlur={() => handleAddTag(activeNote)}
          />
        </div>

        <div className="note-editor-footer">
          <span className="note-footer-meta">
            更新于 {activeNote.updatedAt} · {charCount} 字
          </span>
          <div className="note-color-dots" role="group" aria-label="便签色标">
            <button
              type="button"
              className={`note-color-dot is-clear ${!activeNote.color ? "is-active" : ""}`}
              title="无色标"
              aria-label="无色标"
              onClick={() => handleUpdateNote(activeNote.id, { color: undefined })}
            />
            {NOTE_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                className={`note-color-dot ${activeNote.color === c.value ? "is-active" : ""}`}
                style={{ backgroundColor: c.value }}
                title={`色标：${c.label}`}
                aria-label={`色标：${c.label}`}
                onClick={() =>
                  handleUpdateNote(activeNote.id, {
                    color: activeNote.color === c.value ? undefined : c.value,
                  })
                }
              />
            ))}
          </div>
        </div>
      </section>
    );
  };

  return (
    <div className={`widget-stage ${snowEnabled ? "has-snow-roof" : ""}`}>
      <RoofSnowBank enabled={snowEnabled} wide={notesExpanded} />
      <div className={`widget-shell ${locked ? "is-locked" : ""}`}>
        <TopResizeHandles enabled={!locked && snowEnabled} />
        <SnowOverlay
          enabled={snowEnabled}
          variant="header"
          density={notesExpanded ? "wide" : "compact"}
        />

        <header
          className={`widget-header ${locked ? "is-locked" : ""}`}
          onMouseDown={handleHeaderMouseDown}
        >
          <div className="header-tabs">
            <span className="tab-btn is-active" style={{ cursor: "inherit" }}>
              便签
            </span>
          </div>

          <div className="header-actions">
            <button
              type="button"
              className={`icon-btn ${locked ? "is-active" : ""}`}
              title={locked ? "解锁窗口位置与大小" : "锁定窗口防止误触"}
              aria-label="切换窗口锁定"
              onClick={() => toggleLock("notes", !locked)}
            >
              {locked ? <Lock size={14} /> : <Unlock size={14} />}
            </button>
            <button
              type="button"
              className="icon-btn"
              title="新建便签 (Ctrl+N)"
              aria-label="新建便签"
              onClick={handleCreateNote}
            >
              <Plus size={16} />
            </button>
            <button
              type="button"
              className={`icon-btn ${showFilterBar || hasFilter ? "is-active" : ""}`}
              title="按标签筛选 / 搜索 (Ctrl+F)"
              aria-label="筛选便签"
              onClick={() => {
                if (!notesExpanded && editingNoteId) handleCloseEditor();
                setShowFilterBar((v) => !v);
              }}
            >
              <Filter size={14} />
            </button>
            <button
              type="button"
              data-tour="notes-expand-btn"
              className={`icon-btn ${notesExpanded ? "is-active" : ""}`}
              title={notesExpanded ? "收起为单栏便签列表" : "展开双栏记事本（左列表 + 右编辑）"}
              aria-label="切换双栏记事本模式"
              onClick={handleToggleDualPane}
            >
              {notesExpanded ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
            </button>
            <button
              type="button"
              className={`icon-btn ${alwaysOnTop ? "is-active" : ""}`}
              title={alwaysOnTop ? "取消置顶（回到桌面底层）" : "临时置顶窗口"}
              aria-label="切换窗口置顶"
              onClick={() => toggleAlwaysOnTop("notes", !alwaysOnTop)}
            >
              <Pin size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="偏好设置"
              aria-label="打开设置"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={15} />
            </button>
            <button
              type="button"
              className="icon-btn is-close"
              title="关闭便签窗口（可在主窗或托盘随时重新打开）"
              aria-label="关闭便签窗口"
              onClick={() => {
                flushPendingSave();
                void toggleWindowVisible("notes", false);
              }}
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Body: Compact Single-Column OR Apple Notes Dual-Pane */}
        {notesExpanded ? (
          <div
            ref={bodyRef}
            className={`notes-body is-expanded ${isResizingPane ? "is-resizing" : ""}`}
            style={{ "--notes-list-width": `${listPaneWidth}px` } as CSSProperties}
          >
            <aside className="notes-sidebar-pane">{renderNotesList()}</aside>
            <div
              className="pane-resizer"
              role="separator"
              aria-orientation="vertical"
              title="拖动调整列表与编辑区比例"
              onPointerDown={startPaneResize}
            />
            <main className="notes-editor-pane">{renderNoteEditor()}</main>
          </div>
        ) : activeNote ? (
          renderNoteEditor()
        ) : (
          renderNotesList()
        )}

        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={data.settings}
          dataDir={dataDir}
          isCustomDataDir={isCustomDataDir}
          autostartEnabled={autostartEnabled}
          notesVisible={windowState.notesVisible}
          weatherVisible={windowState.weatherClockVisible}
          onUpdateSettings={(patch, debounceMs) =>
            updateData(
              (prev) => ({
                ...prev,
                settings: { ...prev.settings, ...patch },
              }),
              debounceMs ? { debounceMs } : undefined
            )
          }
          onUpdateAutostart={updateAutostart}
          onToggleNotesVisible={async (visible) => {
            if (!visible) {
              setSettingsOpen(false);
              flushPendingSave();
            }
            await toggleWindowVisible("notes", visible);
          }}
          onToggleWeatherVisible={(visible) => toggleWindowVisible("weather-clock", visible)}
          onChangeDataDir={updateDataDir}
          onExportBackup={exportBackup}
          onImportBackup={importBackup}
          onResetPositions={resetPositions}
          onReplayTour={handleReplayTour}
        />

        <FeatureTour
          windowKey="notes"
          steps={NOTES_TOUR_STEPS}
          ready={!loading && !settingsOpen}
          replayNonce={tourReplayNonce}
        />

        <UndoToast
          toast={undoToast}
          onUndo={triggerUndo}
          onDismiss={dismissUndo}
          onMouseEnter={pauseUndoTimer}
          onMouseLeave={resumeUndoTimer}
        />
      </div>
    </div>
  );
}
