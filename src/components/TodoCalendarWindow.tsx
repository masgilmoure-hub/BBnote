import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Bell,
  Calendar,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Lock,
  PanelRightClose,
  Pin,
  Plus,
  RotateCcw,
  Settings,
  Unlock,
  X,
} from "lucide-react";
import { startWindowDragging } from "../api/bridge";
import { useBbnoteStore } from "../hooks/useBbnoteStore";
import { EVENT_COLORS, type TodoItem } from "../types/bbnote";
import {
  buildMonthGrid,
  buildSingleDayDetail,
  buildWeekRow,
  WEEKDAY_LABELS,
  type WeekRowData,
} from "../utils/calendar";
import { addDaysToKey, diffDays, generateId, getCountdownBadge, toDateKey } from "../utils/date";
import { EventDialog, todoToDraft, type EventDraft } from "./EventDialog";
import { SettingsDialog } from "./SettingsDialog";

type TodoTab = "todo" | "done";
type CalendarViewMode = "day" | "week" | "month";

interface ActiveDragState {
  todoId: string;
  title: string;
  color: string;
  x: number;
  y: number;
}

function findDateKeyAtPoint(clientX: number, clientY: number): string | null {
  const elements = document.elementsFromPoint(clientX, clientY);
  for (const el of elements) {
    const cell = (el as HTMLElement).closest?.("[data-date-key]") as HTMLElement | null;
    if (cell?.dataset.dateKey) {
      return cell.dataset.dateKey;
    }
  }
  return null;
}

export function TodoCalendarWindow() {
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
    toggleLock,
    toggleAlwaysOnTop,
    setCalendarExpanded,
    updateDataDir,
    updateAutostart,
    exportBackup,
    importBackup,
    resetPositions,
  } = useBbnoteStore(openSettingsCb);

  const [activeTab, setActiveTab] = useState<TodoTab>("todo");
  const [newTitle, setNewTitle] = useState("");
  const [showAddBox, setShowAddBox] = useState(false);
  const [editingTodoId, setEditingTodoId] = useState<string | null>(null);
  const [editingTodoTitle, setEditingTodoTitle] = useState("");
  const [todoSidebarHidden, setTodoSidebarHidden] = useState(false);
  const [todoPaneWidth, setTodoPaneWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("bbnote.todoPaneWidth"));
      if (Number.isFinite(saved) && saved >= 175 && saved <= 600) return saved;
    } catch {
      // ignore storage errors
    }
    return 256;
  });
  const [isResizingPane, setIsResizingPane] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  // Midnight-aware current date key so countdown pills and Today highlight stay fresh overnight
  const [todayKey, setTodayKey] = useState(() => toDateKey(new Date()));
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth() + 1);
  const [weekAnchorKey, setWeekAnchorKey] = useState(() => toDateKey(new Date()));
  const [calView, setCalView] = useState<CalendarViewMode>("month");
  const [pickerYear, setPickerYear] = useState(() => new Date().getFullYear());

  useEffect(() => {
    const timer = window.setInterval(() => {
      const nextKey = toDateKey(new Date());
      setTodayKey((prev) => (prev === nextKey ? prev : nextKey));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Custom Pointer-Event Drag & Drop state (immune to WebView2/Tauri HTML5 DnD blocks)
  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const [dropDateKey, setDropDateKey] = useState<string | null>(null);
  const suppressNextBarClickRef = useRef(false);

  // Event Dialog state
  const [eventDialogOpen, setEventDialogOpen] = useState(false);
  const [eventDraft, setEventDraft] = useState<EventDraft | null>(null);

  const addInputRef = useRef<HTMLInputElement>(null);
  const monthPopoverId = useId();
  const monthPopoverRef = useRef<HTMLDivElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  const locked = windowState?.todoCalendarLocked ?? false;
  const alwaysOnTop = windowState?.todoCalendarAlwaysOnTop ?? false;
  const calendarExpanded = windowState?.calendarExpanded ?? true;

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if (locked || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea, [popover], dialog")) return;
    startWindowDragging();
  };

  const todoList = useMemo(() => {
    if (!data) return [];
    const list = data.todos.filter((t) => {
      if (t.calendarOnly) return false;
      return activeTab === "todo" ? !t.done : t.done;
    });
    return [...list].sort((a, b) => {
      if (activeTab === "todo") {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.createdAt.localeCompare(a.createdAt);
      }
      return (b.completedAt || b.updatedAt).localeCompare(a.completedAt || a.updatedAt);
    });
  }, [data, activeTab]);

  const calendarWeeks: WeekRowData[] = useMemo(() => {
    if (!data || !calendarExpanded || calView === "day") return [];
    if (calView === "week") {
      return [buildWeekRow(weekAnchorKey, data.todos)];
    }
    return buildMonthGrid(viewYear, viewMonth, data.todos);
  }, [data, calendarExpanded, calView, viewYear, viewMonth, weekAnchorKey, todayKey]);

  const singleDayDetail = useMemo(() => {
    if (!data || !calendarExpanded || calView !== "day") return null;
    return buildSingleDayDetail(weekAnchorKey, data.todos);
  }, [data, calendarExpanded, calView, weekAnchorKey, todayKey]);

  const scheduleTodoOnDate = useCallback(
    (id: string, targetDateKey: string) => {
      const currentData = dataRef.current;
      if (!currentData) return;
      const item = currentData.todos.find((t) => t.id === id);
      if (!item) return;

      let spanDays = 0;
      if (item.startDate && item.endDate && item.endDate > item.startDate) {
        spanDays = diffDays(item.startDate, item.endDate);
      }
      const newEnd = spanDays > 0 ? addDaysToKey(targetDateKey, spanDays) : targetDateKey;
      const now = new Date().toISOString();

      updateData((prev) => ({
        ...prev,
        todos: prev.todos.map((t) =>
          t.id === id
            ? {
                ...t,
                startDate: targetDateKey,
                endDate: newEnd,
                color:
                  t.color ||
                  EVENT_COLORS[Math.abs(id.charCodeAt(id.length - 1)) % EVENT_COLORS.length].value,
                updatedAt: now,
              }
            : t
        ),
      }));
    },
    [updateData]
  );

  // Clean body class on unmount if drag or resize was active
  useEffect(() => {
    return () => {
      document.body.classList.remove("is-bbnote-dragging", "is-bbnote-resizing");
    };
  }, []);

  const beginPaneResize = useCallback(
    (startEvent: React.PointerEvent) => {
      if (startEvent.button !== 0 || todoSidebarHidden) return;
      startEvent.preventDefault();
      startEvent.stopPropagation();

      const startX = startEvent.clientX;
      const startWidth = todoPaneWidth;
      let latestWidth = startWidth;
      setIsResizingPane(true);
      document.body.classList.add("is-bbnote-resizing");

      const onMove = (ev: PointerEvent) => {
        const containerW = bodyRef.current?.clientWidth || window.innerWidth;
        const maxAllowed = Math.max(220, Math.min(containerW - 340, Math.round(containerW * 0.58)));
        const nextW = Math.round(Math.max(175, Math.min(maxAllowed, startWidth + (ev.clientX - startX))));
        latestWidth = nextW;
        setTodoPaneWidth(nextW);
      };

      const finish = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        document.body.classList.remove("is-bbnote-resizing");
        setIsResizingPane(false);
        try {
          localStorage.setItem("bbnote.todoPaneWidth", String(latestWidth));
        } catch {
          // ignore storage errors
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [todoPaneWidth, todoSidebarHidden]
  );

  const beginPointerDrag = useCallback(
    (
      item: TodoItem,
      startEvent: React.PointerEvent,
      thresholdPx: number,
      fromCalendarBar: boolean
    ) => {
      if (startEvent.button !== 0 || !calendarExpanded) return;
      const startX = startEvent.clientX;
      const startY = startEvent.clientY;
      let started = false;
      const pillColor =
        item.color ||
        (item.pinned
          ? "#F59E0B"
          : EVENT_COLORS[Math.abs(item.id.charCodeAt(item.id.length - 1)) % EVENT_COLORS.length]
              .value);

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown);
        document.body.classList.remove("is-bbnote-dragging");
        setActiveDrag(null);
        setDropDateKey(null);
      };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!started) {
          if (Math.hypot(dx, dy) < thresholdPx) return;
          started = true;
          if (fromCalendarBar) {
            suppressNextBarClickRef.current = true;
          }
          document.body.classList.add("is-bbnote-dragging");
        }
        setActiveDrag({
          todoId: item.id,
          title: item.title,
          color: pillColor,
          x: ev.clientX,
          y: ev.clientY,
        });
        const hitDate = findDateKeyAtPoint(ev.clientX, ev.clientY);
        setDropDateKey(hitDate);
      };

      const onUp = (ev: PointerEvent) => {
        if (started) {
          const hitDate = findDateKeyAtPoint(ev.clientX, ev.clientY);
          if (hitDate) {
            scheduleTodoOnDate(item.id, hitDate);
          }
          if (fromCalendarBar) {
            setTimeout(() => {
              suppressNextBarClickRef.current = false;
            }, 60);
          }
        }
        cleanup();
      };

      const onCancel = () => {
        suppressNextBarClickRef.current = false;
        cleanup();
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          suppressNextBarClickRef.current = false;
          cleanup();
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown);
    },
    [calendarExpanded, scheduleTodoOnDate]
  );

  const handleAddTodo = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    const created: TodoItem = {
      id: generateId("todo"),
      title,
      done: false,
      pinned: false,
      createdAt: now,
      updatedAt: now,
      reminderFired: false,
      calendarOnly: false,
    };
    updateData((prev) => ({
      ...prev,
      todos: [created, ...prev.todos],
    }));
    setNewTitle("");
    setActiveTab("todo");
  };

  const handleToggleDone = (id: string) => {
    const now = new Date().toISOString();
    updateData((prev) => ({
      ...prev,
      todos: prev.todos.map((t) =>
        t.id === id
          ? {
              ...t,
              done: !t.done,
              completedAt: !t.done ? now : undefined,
              updatedAt: now,
            }
          : t
      ),
    }));
  };

  const handleTogglePin = (id: string) => {
    const now = new Date().toISOString();
    updateData((prev) => ({
      ...prev,
      todos: prev.todos.map((t) =>
        t.id === id ? { ...t, pinned: !t.pinned, updatedAt: now } : t
      ),
    }));
  };

  const handleDeleteTodo = (id: string) => {
    updateData((prev) => ({
      ...prev,
      todos: prev.todos.filter((t) => t.id !== id),
    }));
  };

  const handleClearSchedule = (id: string) => {
    const now = new Date().toISOString();
    updateData((prev) => ({
      ...prev,
      todos: prev.todos.map((t) =>
        t.id === id
          ? {
              ...t,
              startDate: undefined,
              endDate: undefined,
              reminderAt: undefined,
              reminderFired: false,
              updatedAt: now,
            }
          : t
      ),
    }));
  };

  const commitInlineEdit = () => {
    if (!editingTodoId) return;
    const trimmed = editingTodoTitle.trim();
    if (trimmed) {
      const now = new Date().toISOString();
      updateData((prev) => ({
        ...prev,
        todos: prev.todos.map((t) =>
          t.id === editingTodoId ? { ...t, title: trimmed, updatedAt: now } : t
        ),
      }));
    }
    setEditingTodoId(null);
    setEditingTodoTitle("");
  };

  const openScheduleForTodo = (todo: TodoItem) => {
    const draft = todoToDraft(todo);
    if (!draft.startDate) {
      const todayKey = toDateKey(new Date());
      draft.startDate = todayKey;
      draft.endDate = todayKey;
    }
    setEventDraft(draft);
    setEventDialogOpen(true);
  };

  const openNewCalendarEvent = (dateKey: string) => {
    setEventDraft({
      title: "",
      startDate: dateKey,
      endDate: dateKey,
      color: EVENT_COLORS[Math.floor(Math.random() * EVENT_COLORS.length)].value,
      reminderAt: "",
      pinned: false,
      done: false,
      calendarOnly: false,
    });
    setEventDialogOpen(true);
  };

  const handleSaveEvent = (draft: EventDraft) => {
    const now = new Date().toISOString();
    if (draft.id) {
      updateData((prev) => ({
        ...prev,
        todos: prev.todos.map((t) => {
          if (t.id !== draft.id) return t;
          const reminderChanged = (t.reminderAt || "") !== draft.reminderAt;
          return {
            ...t,
            title: draft.title,
            startDate: draft.startDate || undefined,
            endDate: draft.endDate || draft.startDate || undefined,
            color: draft.color,
            reminderAt: draft.reminderAt || undefined,
            reminderFired: reminderChanged ? false : t.reminderFired,
            pinned: draft.pinned,
            done: draft.done,
            completedAt: draft.done && !t.done ? now : draft.done ? t.completedAt : undefined,
            calendarOnly: draft.calendarOnly,
            updatedAt: now,
          };
        }),
      }));
    } else {
      const created: TodoItem = {
        id: generateId("todo"),
        title: draft.title,
        done: draft.done,
        pinned: draft.pinned,
        createdAt: now,
        updatedAt: now,
        startDate: draft.startDate || undefined,
        endDate: draft.endDate || draft.startDate || undefined,
        color: draft.color,
        reminderAt: draft.reminderAt || undefined,
        reminderFired: false,
        calendarOnly: draft.calendarOnly,
      };
      updateData((prev) => ({
        ...prev,
        todos: [created, ...prev.todos],
      }));
    }
  };

  const navigateCalendar = (delta: number) => {
    if (calView === "day") {
      const next = addDaysToKey(weekAnchorKey, delta);
      setWeekAnchorKey(next);
      const [y, m] = next.split("-").map(Number);
      setViewYear(y);
      setViewMonth(m);
      return;
    }
    if (calView === "week") {
      const next = addDaysToKey(weekAnchorKey, delta * 7);
      setWeekAnchorKey(next);
      const [y, m] = next.split("-").map(Number);
      setViewYear(y);
      setViewMonth(m);
      return;
    }
    const d = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth() + 1);
  };

  const jumpToToday = () => {
    const now = new Date();
    const todayKey = toDateKey(now);
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth() + 1);
    setWeekAnchorKey(todayKey);
    setCalView("day");
  };

  const switchToWeekView = () => {
    setCalView("week");
    const todayKey = toDateKey(new Date());
    const todayY = Number(todayKey.slice(0, 4));
    const todayM = Number(todayKey.slice(5, 7));
    if (viewYear === todayY && viewMonth === todayM) {
      setWeekAnchorKey(todayKey);
    } else {
      setWeekAnchorKey(`${viewYear}-${String(viewMonth).padStart(2, "0")}-01`);
    }
  };

  if (loading || !data || !windowState) {
    return <div className="widget-shell" />;
  }

  const maxVisibleLanes = calView === "week" ? 10 : 3;

  return (
    <div className={`widget-shell ${locked ? "is-locked" : ""}`}>
      <div
        ref={bodyRef}
        className={`todo-cal-body ${calendarExpanded ? "is-expanded" : ""} ${
          calendarExpanded && todoSidebarHidden ? "todo-hidden" : ""
        }`}
        style={{ "--todo-pane-width": `${todoPaneWidth}px` } as React.CSSProperties}
      >
        {/* Left Column: Todo / Done */}
        <section className="todo-column" aria-label="待办清单">
          <header
            className={`widget-header ${locked ? "is-locked" : ""}`}
            onMouseDown={handleHeaderMouseDown}
          >
            <div className="header-tabs">
              <button
                type="button"
                className={`tab-btn ${activeTab === "todo" ? "is-active" : ""}`}
                onClick={() => setActiveTab("todo")}
              >
                待办清单
              </button>
              <button
                type="button"
                className={`tab-btn ${activeTab === "done" ? "is-active" : ""}`}
                onClick={() => setActiveTab("done")}
              >
                归档
              </button>
            </div>

            <div className="header-actions">
              <button
                type="button"
                className="icon-btn"
                title="新建待办"
                aria-label="新建待办"
                onClick={() => {
                  setActiveTab("todo");
                  setShowAddBox(true);
                  setTimeout(() => addInputRef.current?.focus(), 20);
                }}
              >
                <Plus size={16} />
              </button>

              {!calendarExpanded && (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    title="展开日历"
                    aria-label="展开日历"
                    onClick={() => {
                      setTodoSidebarHidden(false);
                      setCalendarExpanded(true);
                    }}
                  >
                    <CalendarDays size={15} />
                  </button>
                  <button
                    type="button"
                    className={`icon-btn ${alwaysOnTop ? "is-active" : ""}`}
                    title={alwaysOnTop ? "取消置顶（回到桌面底层）" : "临时置顶窗口"}
                    aria-label="切换窗口置顶"
                    onClick={() => toggleAlwaysOnTop("todo-calendar", !alwaysOnTop)}
                  >
                    <Pin size={14} />
                  </button>
                  <button
                    type="button"
                    className={`icon-btn ${locked ? "is-active" : ""}`}
                    title={locked ? "解锁窗口位置与大小" : "锁定窗口防止误触"}
                    aria-label="切换窗口锁定"
                    onClick={() => toggleLock("todo-calendar", !locked)}
                  >
                    {locked ? <Lock size={14} /> : <Unlock size={14} />}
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
                </>
              )}
            </div>
          </header>

          {/* Quick Add Input */}
          {(showAddBox || activeTab === "todo") && activeTab === "todo" && (
            <form className="todo-add-form" onSubmit={handleAddTodo}>
              <input
                ref={addInputRef}
                className="todo-add-input"
                type="text"
                value={newTitle}
                placeholder="输入待办，按 Enter 添加…"
                onChange={(e) => setNewTitle(e.target.value)}
              />
            </form>
          )}

          {/* Todo Rows */}
          <div className="todo-list scroller">
            {todoList.length === 0 ? (
              <div className="todo-empty">
                {activeTab === "todo"
                  ? "暂无待办，在上方输入内容按回车即可快速记录"
                  : "暂无已归档待办"}
              </div>
            ) : (
              todoList.map((item) => {
                const badge = getCountdownBadge(item.startDate, item.endDate, item.done);
                const isEditing = editingTodoId === item.id;
                const isDraggingThis = activeDrag?.todoId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`todo-row ${item.done ? "is-done" : ""} ${
                      isDraggingThis ? "is-dragging" : ""
                    }`}
                  >
                    <div
                      className="todo-bullet-handle"
                      title={
                        calendarExpanded && !item.done
                          ? "按住圆点可拖动到右侧日历排程"
                          : undefined
                      }
                      onPointerDown={(e) => {
                        if (!item.done && !isEditing) {
                          e.preventDefault();
                          beginPointerDrag(item, e, 3, false);
                        }
                      }}
                    >
                      <span className={`todo-dot ${item.pinned ? "is-pinned" : ""}`} />
                    </div>

                    <div
                      className="todo-content"
                      onPointerDown={(e) => {
                        if (!item.done && !isEditing && calendarExpanded) {
                          beginPointerDrag(item, e, 8, false);
                        }
                      }}
                      onDoubleClick={() => {
                        setEditingTodoId(item.id);
                        setEditingTodoTitle(item.title);
                      }}
                    >
                      {isEditing ? (
                        <input
                          className="todo-inline-input"
                          value={editingTodoTitle}
                          autoFocus
                          onChange={(e) => setEditingTodoTitle(e.target.value)}
                          onBlur={commitInlineEdit}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitInlineEdit();
                            if (e.key === "Escape") {
                              setEditingTodoId(null);
                              setEditingTodoTitle("");
                            }
                          }}
                        />
                      ) : (
                        <>
                          <span className="todo-title">{item.title}</span>
                          {badge && (
                            <span className={`countdown-pill variant-${badge.variant}`}>
                              {badge.text}
                            </span>
                          )}
                          {item.reminderAt && !item.done && !item.reminderFired && (
                            <span
                              className="reminder-mini"
                              title={`提醒：${item.reminderAt.replace("T", " ")}`}
                            >
                              <Bell size={11} />
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="todo-hover-actions">
                        <button
                          type="button"
                          className="circle-action act-done"
                          title={item.done ? "恢复至待办" : "标记完成并归档"}
                          aria-label={item.done ? "恢复至待办" : "标记完成"}
                          onClick={() => handleToggleDone(item.id)}
                        >
                          {item.done ? (
                            <RotateCcw size={11} />
                          ) : (
                            <Check size={12} strokeWidth={2.8} />
                          )}
                        </button>
                        {!item.done && (
                          <>
                            <button
                              type="button"
                              className="circle-action act-pin"
                              title={item.pinned ? "取消置顶" : "置顶标黄"}
                              aria-label="切换置顶"
                              onClick={() => handleTogglePin(item.id)}
                            >
                              <ArrowUp size={12} strokeWidth={2.6} />
                            </button>
                            <button
                              type="button"
                              className="circle-action act-schedule"
                              title="设置日期 / 跨天色条 / 提醒"
                              aria-label="排程与提醒"
                              onClick={() => openScheduleForTodo(item)}
                            >
                              <Calendar size={11} />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="circle-action act-delete"
                          title="删除"
                          aria-label="删除待办"
                          onClick={() => handleDeleteTodo(item.id)}
                        >
                          <X size={12} strokeWidth={2.6} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {calendarExpanded && activeTab === "todo" && (
            <div className="todo-drag-hint">按住圆点可拖动到右侧日历规划日程</div>
          )}
        </section>

        {/* Draggable splitter + collapsible nub between Todo & Calendar */}
        {calendarExpanded && (
          <div className="sidebar-collapse-strip">
            {!todoSidebarHidden && (
              <div
                className={`sidebar-resize-handle ${isResizingPane ? "is-resizing" : ""}`}
                title="左右拖动调节待办与日历比例（双击恢复默认）"
                onPointerDown={beginPaneResize}
                onDoubleClick={() => {
                  setTodoPaneWidth(256);
                  try {
                    localStorage.setItem("bbnote.todoPaneWidth", "256");
                  } catch {
                    // ignore
                  }
                }}
              />
            )}
            <button
              type="button"
              className="sidebar-toggle-nub"
              title={todoSidebarHidden ? "展开左侧待办栏" : "收起左侧待办栏"}
              aria-label={todoSidebarHidden ? "展开左侧待办栏" : "收起左侧待办栏"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => setTodoSidebarHidden((h) => !h)}
            >
              {todoSidebarHidden ? <ChevronRight size={12} /> : <ChevronLeft size={12} />}
            </button>
          </div>
        )}

        {/* Right Panel: Calendar */}
        {calendarExpanded && (
          <section className="calendar-panel" aria-label="日历日程">
            <header
              className={`calendar-toolbar ${locked ? "is-locked" : ""}`}
              onMouseDown={handleHeaderMouseDown}
            >
              <div className="cal-nav-group">
                <button
                  type="button"
                  className="icon-btn"
                  title={calView === "day" ? "前一天" : calView === "week" ? "上一周" : "上个月"}
                  aria-label="上一周期"
                  onClick={() => navigateCalendar(-1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={calView === "day" ? "后一天" : calView === "week" ? "下一周" : "下个月"}
                  aria-label="下一周期"
                  onClick={() => navigateCalendar(1)}
                >
                  <ChevronRight size={16} />
                </button>

                <button
                  type="button"
                  className="cal-month-trigger"
                  popoverTarget={monthPopoverId}
                  onClick={() => setPickerYear(viewYear)}
                >
                  <span>
                    {viewYear}年{viewMonth}月
                  </span>
                  <ChevronDown size={14} />
                </button>

                {/* Native viewport-aware month/year selector popover */}
                <div
                  ref={monthPopoverRef}
                  id={monthPopoverId}
                  popover="auto"
                  className="bb-popover"
                >
                  <div className="month-picker-year">
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setPickerYear((y) => y - 1)}
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <span>{pickerYear}年</span>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setPickerYear((y) => y + 1)}
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                  <div className="month-picker-grid">
                    {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`month-cell-btn ${
                          pickerYear === viewYear && m === viewMonth ? "is-active" : ""
                        }`}
                        onClick={() => {
                          setViewYear(pickerYear);
                          setViewMonth(m);
                          setWeekAnchorKey(`${pickerYear}-${String(m).padStart(2, "0")}-01`);
                          monthPopoverRef.current?.hidePopover();
                        }}
                      >
                        {m}月
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="header-actions" style={{ gap: 6 }}>
                <div className="cal-view-pills">
                  <button
                    type="button"
                    className={`cal-pill ${calView === "day" ? "is-active" : ""}`}
                    onClick={jumpToToday}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    className={`cal-pill ${calView === "week" ? "is-active" : ""}`}
                    onClick={switchToWeekView}
                  >
                    Week
                  </button>
                  <button
                    type="button"
                    className={`cal-pill ${calView === "month" ? "is-active" : ""}`}
                    onClick={() => setCalView("month")}
                  >
                    Month
                  </button>
                </div>

                <button
                  type="button"
                  className="icon-btn"
                  title="收起日历（切换为紧凑待办条）"
                  aria-label="收起日历"
                  onClick={() => setCalendarExpanded(false)}
                >
                  <PanelRightClose size={15} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${alwaysOnTop ? "is-active" : ""}`}
                  title={alwaysOnTop ? "取消置顶（回到桌面底层）" : "临时置顶窗口"}
                  aria-label="切换窗口置顶"
                  onClick={() => toggleAlwaysOnTop("todo-calendar", !alwaysOnTop)}
                >
                  <Pin size={14} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${locked ? "is-active" : ""}`}
                  title={locked ? "解锁窗口位置与大小" : "锁定窗口防止误触"}
                  aria-label="切换窗口锁定"
                  onClick={() => toggleLock("todo-calendar", !locked)}
                >
                  {locked ? <Lock size={14} /> : <Unlock size={14} />}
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

            {calView === "day" && singleDayDetail ? (
              <div
                data-date-key={singleDayDetail.dateKey}
                className={`cal-day-view scroller ${
                  dropDateKey === singleDayDetail.dateKey ? "is-drop-target" : ""
                }`}
                onDoubleClick={() => openNewCalendarEvent(singleDayDetail.dateKey)}
              >
                <div className="day-view-banner">
                  <div className="day-view-date-info">
                    <div className="day-view-main-row">
                      <span className="day-view-big-date">
                        {singleDayDetail.month}月{singleDayDetail.day}日
                      </span>
                      <span className="day-view-weekday">{singleDayDetail.weekdayLabel}</span>
                      {singleDayDetail.isToday && (
                        <span className="day-view-today-tag">今天</span>
                      )}
                      {singleDayDetail.holidayBadge && (
                        <span
                          className={`cal-holiday-badge ${
                            singleDayDetail.holidayBadge === "休" ? "is-rest" : "is-work"
                          }`}
                        >
                          {singleDayDetail.holidayBadge}
                        </span>
                      )}
                    </div>
                    <div className="day-view-sub-row">
                      <span>{singleDayDetail.lunarFullLabel}</span>
                      {singleDayDetail.festivalTag && (
                        <span className="cal-festival-tag" style={{ marginTop: 0 }}>
                          {singleDayDetail.festivalTag}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="header-actions" style={{ gap: 6 }}>
                    {!singleDayDetail.isToday && (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: "4px 10px", fontSize: 12 }}
                        onClick={jumpToToday}
                      >
                        回到今天
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: "4px 10px", fontSize: 12 }}
                      onClick={() => openNewCalendarEvent(singleDayDetail.dateKey)}
                    >
                      + 添加日程
                    </button>
                  </div>
                </div>

                <div className="day-view-list">
                  {singleDayDetail.items.length === 0 ? (
                    <div className="todo-empty">
                      当天暂无日程安排
                      <br />
                      可从左侧按住圆点拖入待办，或双击此处快速新建
                    </div>
                  ) : (
                    singleDayDetail.items.map((item) => {
                      const barColor = item.color || (item.pinned ? "#F59E0B" : "#0EA5E9");
                      const isMultiDay =
                        item.startDate && item.endDate && item.endDate > item.startDate;
                      return (
                        <div
                          key={item.id}
                          className={`day-event-card ${item.done ? "is-done" : ""}`}
                          onClick={() => openScheduleForTodo(item)}
                        >
                          <span
                            className="day-event-accent"
                            style={{ backgroundColor: barColor }}
                          />
                          <button
                            type="button"
                            className="circle-action act-done"
                            style={{
                              width: 19,
                              height: 19,
                              background: item.done ? "#22c55e" : "rgba(255,255,255,0.14)",
                            }}
                            title={item.done ? "恢复未完成" : "标记完成"}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleDone(item.id);
                            }}
                          >
                            <Check size={11} strokeWidth={2.8} />
                          </button>
                          <div className="day-event-body">
                            <div className="day-event-title">{item.title}</div>
                            <div className="day-event-meta">
                              {isMultiDay && (
                                <span>
                                  {item.startDate?.slice(5)} ~ {item.endDate?.slice(5)}
                                </span>
                              )}
                              {item.reminderAt && (
                                <span className="reminder-mini" style={{ marginLeft: 0 }}>
                                  <Bell size={11} />
                                  {item.reminderAt.replace("T", " ")}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="cal-weekdays">
                  {WEEKDAY_LABELS.map((w) => (
                    <div key={w} className="cal-weekday-cell">
                      {w}
                    </div>
                  ))}
                </div>

                <div className="cal-grid-body">
                  {calendarWeeks.map((week, wi) => {
                    const visibleSegments = week.segments.filter((s) => s.lane < maxVisibleLanes);
                    const overflowByCol = [0, 0, 0, 0, 0, 0, 0];
                    for (const seg of week.segments) {
                      if (seg.lane >= maxVisibleLanes) {
                        for (let c = seg.startCol; c < seg.startCol + seg.span && c < 7; c++) {
                          overflowByCol[c] += 1;
                        }
                      }
                    }
                    return (
                      <div
                        key={week.days[0].dateKey || wi}
                        className={`cal-week-row ${calView === "week" ? "is-week-view" : ""}`}
                      >
                        {/* Background day cells (pointer drop targets & double-click creators) */}
                        <div className="cal-day-cells">
                          {week.days.map((day, colIdx) => {
                            const isDrop = dropDateKey === day.dateKey;
                            const hiddenCount = overflowByCol[colIdx];
                            return (
                              <div
                                key={day.dateKey}
                                data-date-key={day.dateKey}
                                className={`cal-day-cell ${
                                  !day.inCurrentMonth && calView === "month" ? "is-other-month" : ""
                                } ${day.isToday ? "is-today" : ""} ${isDrop ? "is-drop-target" : ""}`}
                                onDoubleClick={() => openNewCalendarEvent(day.dateKey)}
                              >
                                <div className="cal-day-header">
                                  <span className="cal-day-left">
                                    <span className="cal-day-num">{day.day}</span>
                                    {day.holidayBadge && (
                                      <span
                                        className={`cal-holiday-badge ${
                                          day.holidayBadge === "休" ? "is-rest" : "is-work"
                                        }`}
                                      >
                                        {day.holidayBadge}
                                      </span>
                                    )}
                                  </span>
                                  <span className="cal-lunar">{day.lunarLabel}</span>
                                </div>

                                {day.festivalTag && (
                                  <span className="cal-festival-tag" title={day.festivalTag}>
                                    {day.festivalTag}
                                  </span>
                                )}

                                {hiddenCount > 0 && (
                                  <button
                                    type="button"
                                    className="cal-overflow-more"
                                    title={`还有 ${hiddenCount} 条日程，点击查看当日全部`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setWeekAnchorKey(day.dateKey);
                                      setViewYear(day.year);
                                      setViewMonth(day.month);
                                      setCalView("day");
                                    }}
                                  >
                                    +{hiddenCount}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Spanning colored event bars layer */}
                        <div className="cal-bars-layer">
                          {visibleSegments.map((seg) => (
                            <div
                              key={`${seg.todo.id}-${seg.startCol}`}
                              className={`cal-event-bar ${seg.todo.done ? "is-done" : ""} ${
                                seg.continuesLeft ? "continues-left" : ""
                              } ${seg.continuesRight ? "continues-right" : ""}`}
                              style={{
                                gridColumn: `${seg.startCol + 1} / span ${seg.span}`,
                                gridRow: seg.lane + 1,
                                backgroundColor: seg.color,
                              }}
                              title={`${seg.todo.title}${
                                seg.todo.reminderAt
                                  ? ` (提醒: ${seg.todo.reminderAt.replace("T", " ")})`
                                  : ""
                              }`}
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                beginPointerDrag(seg.todo, e, 5, true);
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (suppressNextBarClickRef.current) return;
                                openScheduleForTodo(seg.todo);
                              }}
                            >
                              <span className="cal-event-dot" />
                              <span className="cal-event-label">{seg.todo.title}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        )}
      </div>

      {/* Floating drag ghost pill */}
      {activeDrag && (
        <div
          className="drag-ghost-pill"
          style={{
            left: activeDrag.x + 12,
            top: activeDrag.y - 14,
          }}
        >
          <span
            className="todo-dot"
            style={{ backgroundColor: activeDrag.color, flexShrink: 0 }}
          />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
            {activeDrag.title}
          </span>
        </div>
      )}

      {/* Event / Schedule Dialog */}
      <EventDialog
        open={eventDialogOpen}
        draft={eventDraft}
        onClose={() => setEventDialogOpen(false)}
        onSave={handleSaveEvent}
        onDelete={handleDeleteTodo}
        onClearSchedule={handleClearSchedule}
      />

      {/* Settings Dialog */}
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
