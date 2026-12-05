import { useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  Home,
  Pencil,
  Plus,
  Star,
  Sun,
  Tag,
  X,
} from "lucide-react";
import type { TodoCategory } from "../types/bbnote";

export type TodoCategoryFilter =
  | "all"
  | "today"
  | "important"
  | "scheduled"
  | `cat:${string}`;

export interface CategoryCounts {
  all: number;
  today: number;
  important: number;
  scheduled: number;
  byCategory: Record<string, number>;
}

interface CategoryDrawerProps {
  open: boolean;
  activeFilter: TodoCategoryFilter;
  categories: TodoCategory[];
  counts: CategoryCounts;
  onSelectFilter: (filter: TodoCategoryFilter) => void;
  onClose: () => void;
  onAddCategory: (name: string) => void;
  onRenameCategory: (id: string, name: string) => void;
  onDeleteCategory: (id: string) => void;
}

export function CategoryDrawer({
  open,
  activeFilter,
  categories,
  counts,
  onSelectFilter,
  onClose,
  onAddCategory,
  onRenameCategory,
  onDeleteCategory,
}: CategoryDrawerProps) {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const addInputRef = useRef<HTMLInputElement>(null);
  const clickTimerRef = useRef<number | null>(null);

  const clearClickTimer = () => {
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearClickTimer();
  }, []);

  useEffect(() => {
    if (!open) {
      clearClickTimer();
      setAdding(false);
      setNewName("");
      setEditingId(null);
      setEditingName("");
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editingId) {
          e.preventDefault();
          e.stopPropagation();
          setEditingId(null);
          return;
        }
        if (adding) {
          e.preventDefault();
          e.stopPropagation();
          setAdding(false);
          setNewName("");
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, editingId, adding, onClose]);

  const commitAdd = () => {
    const trimmed = newName.trim();
    if (trimmed) {
      onAddCategory(trimmed);
    }
    setNewName("");
    setAdding(false);
  };

  const commitRename = () => {
    if (!editingId) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenameCategory(editingId, trimmed);
    }
    setEditingId(null);
    setEditingName("");
  };

  if (!open) return null;

  const builtInItems: Array<{
    key: TodoCategoryFilter;
    label: string;
    count: number;
    icon: React.ReactNode;
    color: string;
  }> = [
    {
      key: "today",
      label: "今日焦点",
      count: counts.today,
      icon: <Sun size={14} />,
      color: "#fbbf24",
    },
    {
      key: "important",
      label: "重要",
      count: counts.important,
      icon: <Star size={14} />,
      color: "#fb7185",
    },
    {
      key: "scheduled",
      label: "已排程",
      count: counts.scheduled,
      icon: <CalendarDays size={14} />,
      color: "#2dd4bf",
    },
    {
      key: "all",
      label: "Todo List",
      count: counts.all,
      icon: <Home size={14} />,
      color: "#38bdf8",
    },
  ];

  return (
    <div className="cat-drawer-layer" role="dialog" aria-label="Todo 分类菜单">
      <div className="cat-drawer-scrim" onClick={onClose} />
      <aside className="cat-drawer-panel">
        <div className="cat-drawer-head">
          <span className="cat-drawer-title">分类视图</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="收起分类抽屉"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>

        <div className="cat-drawer-scroll scroller">
          <div className="cat-group">
            {builtInItems.map((item) => {
              const active = activeFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`cat-item ${active ? "is-active" : ""}`}
                  onClick={() => {
                    onSelectFilter(item.key);
                    onClose();
                  }}
                >
                  <span className="cat-item-icon" style={{ color: item.color }}>
                    {item.icon}
                  </span>
                  <span className="cat-item-label">{item.label}</span>
                  {item.count > 0 && <span className="cat-item-count">{item.count}</span>}
                </button>
              );
            })}
          </div>

          <div className="cat-divider" />

          <div className="cat-section-caption">
            <span>自定义分类</span>
            <span className="cat-section-tip">双击可改名</span>
          </div>

          <div className="cat-group">
            {categories.map((cat) => {
              const filterKey: TodoCategoryFilter = `cat:${cat.id}`;
              const active = activeFilter === filterKey;
              const isEditing = editingId === cat.id;
              const cnt = counts.byCategory[cat.id] ?? 0;

              if (isEditing) {
                return (
                  <div key={cat.id} className="cat-item is-editing">
                    <span
                      className="cat-item-icon"
                      style={{ color: cat.color || "#38bdf8" }}
                    >
                      <Tag size={13} />
                    </span>
                    <input
                      className="cat-inline-input"
                      type="text"
                      value={editingName}
                      autoFocus
                      maxLength={20}
                      onChange={(e) => setEditingName(e.target.value)}
                      onBlur={commitRename}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          commitRename();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditingId(null);
                        }
                      }}
                    />
                  </div>
                );
              }

              return (
                <div
                  key={cat.id}
                  className={`cat-item ${active ? "is-active" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    clearClickTimer();
                    clickTimerRef.current = window.setTimeout(() => {
                      clickTimerRef.current = null;
                      onSelectFilter(filterKey);
                      onClose();
                    }, 185);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    clearClickTimer();
                    setEditingId(cat.id);
                    setEditingName(cat.name);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectFilter(filterKey);
                      onClose();
                    }
                  }}
                >
                  <span
                    className="cat-item-icon"
                    style={{ color: cat.color || "#38bdf8" }}
                  >
                    <Tag size={13} />
                  </span>
                  <span className="cat-item-label" title={`${cat.name}（双击重命名）`}>
                    {cat.name}
                  </span>
                  <span className="cat-item-hover-btns">
                    <button
                      type="button"
                      className="cat-mini-btn"
                      title="重命名分类"
                      aria-label={`重命名 ${cat.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingId(cat.id);
                        setEditingName(cat.name);
                      }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      className="cat-mini-btn is-danger"
                      title="删除分类（保留任务）"
                      aria-label={`删除 ${cat.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCategory(cat.id);
                      }}
                    >
                      <X size={11} />
                    </button>
                  </span>
                  {cnt > 0 && <span className="cat-item-count">{cnt}</span>}
                </div>
              );
            })}
          </div>
        </div>

        <div className="cat-drawer-foot">
          {adding ? (
            <form
              className="cat-add-form"
              onSubmit={(e) => {
                e.preventDefault();
                commitAdd();
              }}
            >
              <input
                ref={addInputRef}
                className="cat-inline-input"
                type="text"
                value={newName}
                maxLength={20}
                placeholder="输入分类名，按 Enter…"
                autoFocus
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.nativeEvent.isComposing) {
                    e.preventDefault();
                  }
                }}
                onBlur={commitAdd}
              />
            </form>
          ) : (
            <button
              type="button"
              className="cat-add-trigger"
              onClick={() => {
                setAdding(true);
                setTimeout(() => addInputRef.current?.focus(), 20);
              }}
            >
              <Plus size={14} />
              <span>新建分类</span>
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
