import { useCallback, useEffect, useMemo, useState } from "react";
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
import type { NoteItem } from "../types/bbnote";
import { formatDisplayDateTime, generateId } from "../utils/date";
import { extractUrls } from "../utils/url";
import { SettingsDialog } from "./SettingsDialog";

export function NotesWindow() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const openSettingsCb = useCallback(() => setSettingsOpen(true), []);

  const {
    data,
    windowState,
    dataDir,
    isCustomDataDir,
    autostartEnabled,
    loading,
    updateData,
    flushPendingSave,
    toggleLock,
    toggleAlwaysOnTop,
    updateDataDir,
    updateAutostart,
    exportBackup,
    importBackup,
    resetPositions,
  } = useBbnoteStore(openSettingsCb);

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [newTagDraft, setNewTagDraft] = useState("");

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

  const handleCreateNote = () => {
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
  };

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

  const handleDeleteNote = (id: string) => {
    updateData((prev) => ({
      ...prev,
      notes: prev.notes.filter((n) => n.id !== id),
    }));
    if (editingNoteId === id) {
      setEditingNoteId(null);
    }
  };

  const handleCloseEditor = () => {
    flushPendingSave();
    if (activeNote) {
      const isBlankContent = !activeNote.title.trim() && !activeNote.content.trim();
      if (isBlankContent) {
        handleDeleteNote(activeNote.id);
      }
    }
    setEditingNoteId(null);
    setNewTagDraft("");
  };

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
    return <div className="widget-shell" />;
  }

  const hasFilter = Boolean(selectedTag || searchQuery.trim());

  return (
    <div className={`widget-shell ${locked ? "is-locked" : ""}`}>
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
            title="新建便签"
            aria-label="新建便签"
            onClick={handleCreateNote}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            className={`icon-btn ${showFilterBar || hasFilter ? "is-active" : ""}`}
            title="按标签筛选 / 搜索"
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

          <input
            className="note-title-input"
            type="text"
            value={activeNote.title}
            placeholder="输入标题…"
            autoFocus={!activeNote.title}
            onChange={(e) => handleUpdateNote(activeNote.id, { title: e.target.value }, 180)}
            onBlur={flushPendingSave}
          />

          <textarea
            className="note-content-area scroller"
            value={activeNote.content}
            placeholder="开始记录纯文本内容（网址会自动识别为可点击链接）…"
            onChange={(e) => handleUpdateNote(activeNote.id, { content: e.target.value }, 180)}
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
                if (e.key === "Enter" || e.key === ",") {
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
        onChangeDataDir={updateDataDir}
        onExportBackup={exportBackup}
        onImportBackup={importBackup}
        onResetPositions={resetPositions}
      />
    </div>
  );
}
