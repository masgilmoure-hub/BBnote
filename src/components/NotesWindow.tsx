import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUp,
  ExternalLink,
  Filter,
  Lock,
  Pin,
  Plus,
  Settings,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { openExternalUrl, startWindowDragging } from "../api/bridge";
import { useBbnoteStore } from "../hooks/useBbnoteStore";
import { useUndoToast } from "../hooks/useUndoToast";
import type { NoteItem } from "../types/bbnote";
import { formatDisplayDateTime, generateId } from "../utils/date";
import { extractUrls } from "../utils/url";
import { SettingsDialog } from "./SettingsDialog";
import { RoofSnowBank, SnowOverlay } from "./SnowOverlay";
import { TopResizeHandles } from "./TopResizeHandles";
import { UndoToast } from "./UndoToast";
import { AutoGrowTitle } from "./AutoGrowTitle";

export function NotesWindow() {
  const [settingsOpen, setSettingsOpen] = useState(false);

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
  const searchInputRef = useRef<HTMLInputElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  const locked = windowState?.notesLocked ?? false;
  const alwaysOnTop = windowState?.notesAlwaysOnTop ?? false;

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if (locked || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea, [popover], dialog")) return;
    startWindowDragging();
  };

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

  const handleCreateNote = useCallback(() => {
    const now = formatDisplayDateTime();
    const created: NoteItem = {
      id: generateId("note"),
      title: "",
      content: "",
      tags: selectedTag ? [selectedTag] : [],
      pinned: false,
      createdAt: now,
      updatedAt: now,
    };
    updateData((prev) => ({
      ...prev,
      notes: [created, ...prev.notes],
    }));
    setEditingNoteId(created.id);
    setNewTagDraft("");
  }, [selectedTag, updateData]);

  const handleUpdateNote = (id: string, patch: Partial<NoteItem>, debounceMs = 0) => {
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
  };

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

  const handleCloseEditor = useCallback(() => {
    flushPendingSave();
    if (activeNote) {
      const isBlankContent = !activeNote.title.trim() && !activeNote.content.trim();
      if (isBlankContent) {
        handleDeleteNote(activeNote.id, true);
      }
    }
    setEditingNoteId(null);
    setNewTagDraft("");
  }, [activeNote, flushPendingSave, handleDeleteNote]);

  // In-window keyboard shortcuts (Ctrl+N new note, Ctrl+F search, Esc back/clear)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && !e.shiftKey && !e.altKey && key === "n") {
        e.preventDefault();
        if (editingNoteId) handleCloseEditor();
        handleCreateNote();
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && key === "f") {
        e.preventDefault();
        if (editingNoteId) handleCloseEditor();
        setShowFilterBar(true);
        setTimeout(() => searchInputRef.current?.focus(), 20);
        return;
      }

      if (e.key === "Escape") {
        if (editingNoteId) {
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
  }, [editingNoteId, handleCloseEditor, handleCreateNote, searchQuery, selectedTag, showFilterBar]);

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

  return (
    <div className={`widget-stage ${snowEnabled ? "has-snow-roof" : ""}`}>
      <RoofSnowBank enabled={snowEnabled} wide={false} />
      <div className={`widget-shell ${locked ? "is-locked" : ""}`}>
        <TopResizeHandles enabled={!locked && snowEnabled} />
        <SnowOverlay enabled={snowEnabled} variant="header" density="compact" />
        {/* Header matching Reference Image 4 */}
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
              if (editingNoteId) handleCloseEditor();
              setShowFilterBar((v) => !v);
            }}
          >
            <Filter size={14} />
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

      {/* Smooth In-Window Editor vs List */}
      {activeNote ? (
        <section className="note-editor" aria-label="编辑便签">
          <div className="note-editor-bar">
            <button type="button" className="back-btn" onClick={handleCloseEditor}>
              <ArrowLeft size={14} />
              <span>返回列表</span>
            </button>
            <div className="header-actions">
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
            </div>
          </div>

          <AutoGrowTitle
            className="note-title-input"
            value={activeNote.title}
            placeholder="输入标题（Enter 保存返回）…"
            autoFocus={!activeNote.title}
            onChangeValue={(title) => handleUpdateNote(activeNote.id, { title }, 180)}
            onEnter={handleCloseEditor}
            onBlur={flushPendingSave}
          />

          <textarea
            className="note-content-area scroller"
            value={activeNote.content}
            placeholder="开始记录纯文本内容（网址自动识别，Ctrl+Enter 保存返回）…"
            onChange={(e) => handleUpdateNote(activeNote.id, { content: e.target.value }, 180)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleCloseEditor();
              }
            }}
            onBlur={flushPendingSave}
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

          <div className="note-card-time" style={{ margin: 0 }}>
            更新于 {activeNote.updatedAt}
          </div>
        </section>
      ) : (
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

          <div className="notes-list scroller">
            {filteredNotes.length === 0 ? (
              <div className="todo-empty">
                {hasFilter
                  ? "没有匹配的便签，试试清除筛选条件"
                  : "暂无便签，点击右上角「+」新建第一条记录"}
              </div>
            ) : (
              filteredNotes.map((note) => {
                const displayTitle =
                  note.title.trim() ||
                  note.content.trim().split("\n")[0]?.slice(0, 32) ||
                  "无标题便签";
                const previewText = note.content.trim();
                return (
                  <article
                    key={note.id}
                    className="note-card"
                    onClick={() => setEditingNoteId(note.id)}
                  >
                    <div className="note-card-head">
                      <span className={`todo-dot ${note.pinned ? "is-pinned" : ""}`} />
                      <span className="note-card-title">{displayTitle}</span>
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
