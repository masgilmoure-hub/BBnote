import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Bell,
  Calendar,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  ExternalLink,
  Lock,
  Menu,
  PanelRightClose,
  Pin,
  Plus,
  Repeat,
  Settings,
  Star,
  StickyNote,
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
import {
  checkAppUpdate,
  installAppUpdate,
  type AppUpdateHandle,
} from "../utils/updater";
import {
  EVENT_COLORS,
  type RecurrenceRule,
  type TodoCategory,
  type TodoItem,
} from "../types/bbnote";
import {
  buildMonthGrid,
  buildSingleDayDetail,
  buildWeekRow,
  WEEKDAY_LABELS,
  type WeekRowData,
} from "../utils/calendar";
import { addDaysToKey, generateId, getCountdownBadge, toDateKey } from "../utils/date";
import { parseQuickDate } from "../utils/quickDate";
import {
  computeNextRecurringReminderAt,
  formatRecurrenceSummary,
  getActiveOccurrenceDate,
  getEffectiveSpanDays,
  getIsoWeekday,
  reconcileRecurringReminders,
  rescheduleTodoByDrag,
} from "../utils/recurrence";
import { extractUrls } from "../utils/url";
import { EventDialog, todoToDraft, type EventDraft } from "./EventDialog";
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
import { DayOverflowPopover } from "./DayOverflowPopover";
import {
  CategoryDrawer,
  type CategoryCounts,
  type TodoCategoryFilter,
} from "./CategoryDrawer";

type TodoTab = "todo" | "done";
type CalendarViewMode = "day" | "week" | "month";

interface ActiveDragState {
  todoId: string;
  title: string;
  color: string;
  pinned: boolean;
  fromCalendarBar: boolean;
  x: number;
  y: number;
  cardLeft: number;
  cardWidth: number;
  cardHeight: number;
  offsetX: number;
  offsetY: number;
  isOutsideList: boolean;
}

interface ReorderPreview {
  draggedId: string;
  groupIds: string[];
  fromIdx: number;
  toIdx: number;
  shiftPx: number;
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

const TODO_TOUR_STEPS: TourStep[] = [
  {
    id: "quick-date",
    targetSelector: "[data-tour='todo-add']",
    title: "输入时间自动排期",
    description:
      "新增待办时直接输入「明天 15:00 交周报」或「下周五 体检」，回车自动排进日历并设好提醒，同时保留完整原标题。",
    placement: "bottom",
  },
  {
    id: "drag-reorder",
    targetSelector: "[data-tour='todo-list']",
    title: "冰块滑块上下排优先级",
    description:
      "按住任意待办上下拖动，周围条目会顺滑让位调整优先级；横向拖到右侧日历格依然可以直接排期。",
    placement: "right",
  },
  {
    id: "widgets-entry",
    targetSelector: "[data-tour='header-widgets'], [data-tour='settings-btn']",
    title: "便签小记事本 & 倒数日 & 雪顶",
    description:
      "这里可随时开关全新「双栏小记事本」与带「倒数日」的时钟天气小窗；偏好设置里可一键开关冬日飘雪氛围。",
    placement: "bottom",
  },
];

export function TodoCalendarWindow() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tourReplayNonce, setTourReplayNonce] = useState(0);
  const openSettingsCb = useCallback(() => setSettingsOpen(true), []);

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
    setCalendarExpanded,
    updateDataDir,
    updateAutostart,
    exportBackup,
    importBackup,
    resetPositions,
  } = useBbnoteStore(openSettingsCb);

  const {
    toast: undoToast,
    pushUndo,
    triggerUndo,
    dismissUndo,
    pauseUndoTimer,
    resumeUndoTimer,
  } = useUndoToast(5000);

  const [activeTab, setActiveTab] = useState<TodoTab>("todo");
  const [categoryFilter, setCategoryFilter] = useState<TodoCategoryFilter>("all");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [completingIds, setCompletingIds] = useState<Record<string, boolean>>({});
  const completingTimersRef = useRef<Record<string, number>>({});
  const [newTitle, setNewTitle] = useState("");
  const [dismissedQuickMatch, setDismissedQuickMatch] = useState<string | null>(null);
  const [expandedTodoId, setExpandedTodoId] = useState<string | null>(null);
  const [upcomingCollapsed, setUpcomingCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("bbnote.upcomingCollapsed") === "1";
    } catch {
      return false;
    }
  });
  const toggleUpcomingCollapsed = useCallback(() => {
    setUpcomingCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("bbnote.upcomingCollapsed", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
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
  const todoListRef = useRef<HTMLDivElement>(null);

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

  // Custom Pointer-Event Drag & Drop state (immune to WebView2/Tauri HTML5 DnD blocks)
  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null);
  const [dropDateKey, setDropDateKey] = useState<string | null>(null);
  const [reorderPreview, setReorderPreview] = useState<ReorderPreview | null>(null);
  const suppressNextBarClickRef = useRef(false);

  // Event Dialog & Month +N Overflow Popover state
  const [eventDialogOpen, setEventDialogOpen] = useState(false);
  const [eventDraft, setEventDraft] = useState<EventDraft | null>(null);
  const [pendingUpdate, setPendingUpdate] = useState<AppUpdateHandle | null>(null);
  const [bannerInstalling, setBannerInstalling] = useState(false);
  const [bannerPct, setBannerPct] = useState<number | null>(null);
  const [overflowPopover, setOverflowPopover] = useState<{
    dateKey: string;
    rect: DOMRect;
  } | null>(null);
  const [gridBodyHeight, setGridBodyHeight] = useState<number>(0);

  const calGridBodyRef = useRef<HTMLDivElement>(null);
  const addInputRef = useRef<HTMLTextAreaElement>(null);
  const monthPopoverId = useId();
  const monthPopoverRef = useRef<HTMLDivElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  const locked = windowState?.todoCalendarLocked ?? false;
  const alwaysOnTop = windowState?.todoCalendarAlwaysOnTop ?? false;
  const calendarExpanded = windowState?.calendarExpanded ?? true;
  const notesVisible = windowState?.notesVisible ?? true;
  const weatherVisible = windowState?.weatherClockVisible ?? true;

  // Dynamically measure calendar grid height so month/week bars never spill into the row below
  useEffect(() => {
    if (!calendarExpanded || calView === "day") return;
    const el = calGridBodyRef.current;
    if (!el) return;
    let rafId = 0;
    const measure = () => {
      const h = el.clientHeight;
      if (h > 0) setGridBodyHeight(h);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    });
    observer.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [calendarExpanded, calView, loading]);

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if (locked || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea, [popover], dialog")) return;
    startWindowDragging();
  };

  useEffect(() => {
    return () => {
      Object.values(completingTimersRef.current).forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // Gentle silent update check once after startup (desktop app only)
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const update = await checkAppUpdate();
        if (!cancelled && update) {
          setPendingUpdate(update);
        }
      } catch {
        // Silent failure: never bother the user when offline or GitHub is unreachable
      }
    }, 8000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const categories: TodoCategory[] = useMemo(() => data?.categories ?? [], [data]);

  const categoryMap = useMemo(() => {
    const map = new Map<string, TodoCategory>();
    for (const c of categories) {
      map.set(c.id, c);
    }
    return map;
  }, [categories]);

  // Reset active category filter if its custom category was deleted externally (e.g. sync)
  useEffect(() => {
    if (categoryFilter.startsWith("cat:")) {
      const catId = categoryFilter.slice(4);
      if (!categoryMap.has(catId)) {
        setCategoryFilter("all");
      }
    }
  }, [categoryFilter, categoryMap]);

  const getEffectiveScheduleDate = useCallback(
    (t: TodoItem): string | null => {
      if (!t.startDate) return null;
      return t.recurrence ? getActiveOccurrenceDate(t, todayKey) : t.startDate;
    },
    [todayKey]
  );

  const isInTodayFocus = useCallback(
    (t: TodoItem): boolean => {
      const occ = getEffectiveScheduleDate(t);
      return Boolean(occ && occ <= todayKey);
    },
    [getEffectiveScheduleDate, todayKey]
  );

  const categoryCounts: CategoryCounts = useMemo(() => {
    const counts: CategoryCounts = {
      all: 0,
      today: 0,
      important: 0,
      scheduled: 0,
      byCategory: {},
    };
    if (!data) return counts;
    for (const t of data.todos) {
      if (t.calendarOnly || t.done) continue;
      counts.all += 1;
      if (isInTodayFocus(t)) counts.today += 1;
      if (t.pinned) counts.important += 1;
      if (t.startDate || t.recurrence) counts.scheduled += 1;
      if (t.categoryId && categoryMap.has(t.categoryId)) {
        counts.byCategory[t.categoryId] = (counts.byCategory[t.categoryId] ?? 0) + 1;
      }
    }
    return counts;
  }, [data, isInTodayFocus, categoryMap]);

  const activeFilterLabel = useMemo(() => {
    if (categoryFilter === "all") return "Todo List";
    if (categoryFilter === "today") return "今日焦点";
    if (categoryFilter === "important") return "重要";
    if (categoryFilter === "scheduled") return "已排程";
    const catId = categoryFilter.slice(4);
    return categoryMap.get(catId)?.name ?? "Todo List";
  }, [categoryFilter, categoryMap]);

  const todoList = useMemo(() => {
    if (!data) return [];
    const list = data.todos.filter((t) => {
      if (t.calendarOnly) return false;
      if (activeTab === "done") return t.done;
      if (t.done) return false;
      if (categoryFilter === "all") return true;
      if (categoryFilter === "today") return isInTodayFocus(t);
      if (categoryFilter === "important") return t.pinned;
      if (categoryFilter === "scheduled") return Boolean(t.startDate || t.recurrence);
      const targetCatId = categoryFilter.slice(4);
      return t.categoryId === targetCatId;
    });
    return [...list].sort((a, b) => {
      if (activeTab === "todo") {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        const aOrd = a.sortOrder;
        const bOrd = b.sortOrder;
        if (aOrd !== undefined && bOrd !== undefined && aOrd !== bOrd) {
          return aOrd - bOrd;
        }
        if (aOrd !== undefined && bOrd === undefined) return -1;
        if (aOrd === undefined && bOrd !== undefined) return 1;
        return b.createdAt.localeCompare(a.createdAt);
      }
      return (b.completedAt || b.updatedAt).localeCompare(a.completedAt || a.updatedAt);
    });
  }, [data, activeTab, categoryFilter, isInTodayFocus]);

  const { currentTodos, upcomingTodos } = useMemo(() => {
    if (activeTab !== "todo") {
      return { currentTodos: todoList, upcomingTodos: [] as TodoItem[] };
    }
    const current: TodoItem[] = [];
    const upcomingWithDate: Array<{ item: TodoItem; dateKey: string }> = [];
    for (const t of todoList) {
      const effDate = getEffectiveScheduleDate(t);
      if (effDate && effDate > todayKey) {
        upcomingWithDate.push({ item: t, dateKey: effDate });
      } else {
        current.push(t);
      }
    }
    upcomingWithDate.sort((a, b) => {
      if (a.item.pinned !== b.item.pinned) return a.item.pinned ? -1 : 1;
      if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
      const aOrd = a.item.sortOrder;
      const bOrd = b.item.sortOrder;
      if (aOrd !== undefined && bOrd !== undefined && aOrd !== bOrd) {
        return aOrd - bOrd;
      }
      if (aOrd !== undefined && bOrd === undefined) return -1;
      if (aOrd === undefined && bOrd !== undefined) return 1;
      return b.item.createdAt.localeCompare(a.item.createdAt);
    });
    return {
      currentTodos: current,
      upcomingTodos: upcomingWithDate.map((entry) => entry.item),
    };
  }, [activeTab, todoList, getEffectiveScheduleDate, todayKey]);

  const rawQuickDate = useMemo(() => parseQuickDate(newTitle), [newTitle]);
  const quickDateMatch =
    rawQuickDate && rawQuickDate.matchedText !== dismissedQuickMatch
      ? rawQuickDate
      : null;

  useEffect(() => {
    if (!newTitle.trim() && dismissedQuickMatch !== null) {
      setDismissedQuickMatch(null);
    }
  }, [newTitle, dismissedQuickMatch]);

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

  const overflowDayDetail = useMemo(() => {
    if (!data || !overflowPopover) return null;
    return buildSingleDayDetail(overflowPopover.dateKey, data.todos);
  }, [data, overflowPopover, todayKey]);

  // Keep recurring reminders (especially Chinese legal workdays & lunar yearly) reconciled
  useEffect(() => {
    if (!data) return;
    const reconciled = reconcileRecurringReminders(data.todos, new Date());
    if (reconciled) {
      updateData((prev) => {
        const nextTodos = reconcileRecurringReminders(prev.todos, new Date());
        return nextTodos ? { ...prev, todos: nextTodos } : prev;
      });
    }
  }, [data, todayKey, updateData]);

  const restoreTodoSnapshot = useCallback(
    (previousTodo: TodoItem, previousIndex: number) => {
      updateData((prev) => {
        const exists = prev.todos.some((t) => t.id === previousTodo.id);
        if (exists) {
          return {
            ...prev,
            todos: prev.todos.map((t) => (t.id === previousTodo.id ? previousTodo : t)),
          };
        }
        const next = [...prev.todos];
        const insertAt = Math.max(0, Math.min(previousIndex, next.length));
        next.splice(insertAt, 0, previousTodo);
        return { ...prev, todos: next };
      });
    },
    [updateData]
  );

  const scheduleTodoOnDate = useCallback(
    (id: string, targetDateKey: string, fromOccurrenceDate?: string) => {
      const currentData = dataRef.current;
      if (!currentData) return;
      const prevIndex = currentData.todos.findIndex((t) => t.id === id);
      if (prevIndex === -1) return;
      const prevItem = currentData.todos[prevIndex];

      // Avoid no-op drop onto the exact same date
      if (
        (fromOccurrenceDate && fromOccurrenceDate === targetDateKey) ||
        (!fromOccurrenceDate && prevItem.startDate === targetDateKey)
      ) {
        return;
      }

      const nowDate = new Date();
      updateData((prev) => ({
        ...prev,
        todos: prev.todos.map((t) => {
          if (t.id !== id) return t;
          const rescheduled = rescheduleTodoByDrag(
            t,
            targetDateKey,
            fromOccurrenceDate,
            nowDate
          );
          return {
            ...rescheduled,
            color:
              rescheduled.color ||
              EVENT_COLORS[Math.abs(id.charCodeAt(id.length - 1)) % EVENT_COLORS.length].value,
          };
        }),
      }));

      pushUndo(`已调整排程至 ${targetDateKey.slice(5)}`, () =>
        restoreTodoSnapshot(prevItem, prevIndex)
      );
    },
    [pushUndo, restoreTodoSnapshot, updateData]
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

  const reorderTodoItem = useCallback(
    (draggedId: string, targetId: string, position: "before" | "after") => {
      if (draggedId === targetId) return;
      updateData((prev) => {
        const dragged = prev.todos.find((t) => t.id === draggedId);
        const target = prev.todos.find((t) => t.id === targetId);
        if (!dragged || !target || dragged.pinned !== target.pinned) return prev;

        const group = prev.todos
          .filter((t) => {
            if (t.done || t.calendarOnly || t.pinned !== dragged.pinned) return false;
            const effDate = getEffectiveScheduleDate(t);
            return !(effDate && effDate > todayKey);
          })
          .sort((a, b) => {
            const aOrd = a.sortOrder;
            const bOrd = b.sortOrder;
            if (aOrd !== undefined && bOrd !== undefined && aOrd !== bOrd) {
              return aOrd - bOrd;
            }
            if (aOrd !== undefined && bOrd === undefined) return -1;
            if (aOrd === undefined && bOrd !== undefined) return 1;
            return b.createdAt.localeCompare(a.createdAt);
          });

        const withoutDragged = group.filter((t) => t.id !== draggedId);
        const targetIdx = withoutDragged.findIndex((t) => t.id === targetId);
        if (targetIdx < 0) return prev;
        const insertAt = position === "before" ? targetIdx : targetIdx + 1;
        withoutDragged.splice(insertAt, 0, dragged);

        const orderMap = new Map<string, number>();
        withoutDragged.forEach((t, idx) => {
          orderMap.set(t.id, (idx + 1) * 100);
        });

        const nowIso = new Date().toISOString();
        return {
          ...prev,
          todos: prev.todos.map((t) => {
            const nextOrd = orderMap.get(t.id);
            if (nextOrd === undefined) return t;
            return t.id === draggedId
              ? { ...t, sortOrder: nextOrd, updatedAt: nowIso }
              : { ...t, sortOrder: nextOrd };
          }),
        };
      });
    },
    [getEffectiveScheduleDate, todayKey, updateData]
  );

  const beginPointerDrag = useCallback(
    (
      item: TodoItem,
      startEvent: React.PointerEvent,
      thresholdPx: number,
      fromCalendarBar: boolean,
      fromOccurrenceDate?: string,
      canReorder = true
    ) => {
      if (startEvent.button !== 0) return;
      if ((fromCalendarBar || !canReorder) && !calendarExpanded) return;
      const startX = startEvent.clientX;
      const startY = startEvent.clientY;
      const sourceRowEl = !fromCalendarBar
        ? ((startEvent.currentTarget as HTMLElement).closest("[data-todo-id]") as HTMLElement | null)
        : null;
      let started = false;
      let cardLeft = startX - 80;
      let cardWidth = 220;
      let cardHeight = 36;
      let offsetX = 80;
      let offsetY = 18;
      let listScrollTop0 = 0;
      let listRightEdge = Number.POSITIVE_INFINITY;
      let groupMetrics: Array<{ id: string; top: number; height: number; midY: number }> = [];
      let fromIdx = -1;
      let shiftPx = 38;
      let latestToIdx = -1;

      const pillColor =
        item.color ||
        (item.pinned
          ? "#F59E0B"
          : EVENT_COLORS[Math.abs(item.id.charCodeAt(item.id.length - 1)) % EVENT_COLORS.length]
              .value);

      const snapshotReorderMetrics = () => {
        if (fromCalendarBar || !canReorder || !todoListRef.current) return;
        listScrollTop0 = todoListRef.current.scrollTop;
        listRightEdge = todoListRef.current.getBoundingClientRect().right;
        const pinnedFlag = item.pinned ? "1" : "0";
        const rows = Array.from(
          todoListRef.current.querySelectorAll<HTMLElement>(
            `.todo-row[data-todo-id][data-todo-zone="current"][data-todo-pinned="${pinnedFlag}"]`
          )
        );
        groupMetrics = rows.map((el) => {
          const r = el.getBoundingClientRect();
          return {
            id: el.dataset.todoId || "",
            top: r.top,
            height: r.height,
            midY: r.top + r.height / 2,
          };
        });
        fromIdx = groupMetrics.findIndex((m) => m.id === item.id);
        latestToIdx = fromIdx;

        const grabbedRect = sourceRowEl?.getBoundingClientRect();
        if (grabbedRect) {
          cardLeft = grabbedRect.left;
          cardWidth = grabbedRect.width;
          cardHeight = grabbedRect.height;
          offsetX = startX - grabbedRect.left;
          offsetY = startY - grabbedRect.top;
          shiftPx = grabbedRect.height + 2;
        }
        if (fromIdx >= 0 && groupMetrics.length > 1) {
          const neighbor =
            fromIdx + 1 < groupMetrics.length
              ? groupMetrics[fromIdx + 1]
              : groupMetrics[fromIdx - 1];
          const delta = Math.abs(neighbor.top - groupMetrics[fromIdx].top);
          if (delta >= 20 && delta <= 140) {
            shiftPx = delta;
          }
        }
      };

      const computeTargetIndex = (clientY: number): number => {
        if (fromIdx < 0 || groupMetrics.length <= 1) return fromIdx;
        const scrollDelta = todoListRef.current
          ? todoListRef.current.scrollTop - listScrollTop0
          : 0;
        const dragCenterY = clientY + scrollDelta - offsetY + cardHeight / 2;
        let nextTo = fromIdx;
        if (dragCenterY < groupMetrics[fromIdx].midY) {
          for (let i = fromIdx - 1; i >= 0; i--) {
            if (dragCenterY < groupMetrics[i].midY) {
              nextTo = i;
            } else {
              break;
            }
          }
        } else {
          for (let i = fromIdx + 1; i < groupMetrics.length; i++) {
            if (dragCenterY > groupMetrics[i].midY) {
              nextTo = i;
            } else {
              break;
            }
          }
        }
        return nextTo;
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown);
        document.body.classList.remove("is-bbnote-dragging");
        setActiveDrag(null);
        setDropDateKey(null);
        setReorderPreview(null);
      };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!started) {
          if (Math.hypot(dx, dy) < thresholdPx) return;
          started = true;
          snapshotReorderMetrics();
          suppressNextBarClickRef.current = true;
          document.body.classList.add("is-bbnote-dragging");
        }
        const hitDate = calendarExpanded ? findDateKeyAtPoint(ev.clientX, ev.clientY) : null;
        const isOutsideList =
          fromCalendarBar || !canReorder || Boolean(hitDate) || ev.clientX > listRightEdge + 18;
        setActiveDrag({
          todoId: item.id,
          title: item.title,
          color: pillColor,
          pinned: item.pinned,
          fromCalendarBar,
          x: ev.clientX,
          y: ev.clientY,
          cardLeft,
          cardWidth,
          cardHeight,
          offsetX,
          offsetY,
          isOutsideList,
        });
        if (hitDate) {
          setDropDateKey(hitDate);
          latestToIdx = fromIdx;
          setReorderPreview(null);
        } else if (!isOutsideList && fromIdx >= 0 && groupMetrics.length > 1) {
          setDropDateKey(null);
          const nextTo = computeTargetIndex(ev.clientY);
          latestToIdx = nextTo;
          setReorderPreview({
            draggedId: item.id,
            groupIds: groupMetrics.map((m) => m.id),
            fromIdx,
            toIdx: nextTo,
            shiftPx,
          });
        } else {
          setDropDateKey(null);
          latestToIdx = fromIdx;
          setReorderPreview(null);
        }
      };

      const onUp = (ev: PointerEvent) => {
        if (started) {
          const hitDate = calendarExpanded ? findDateKeyAtPoint(ev.clientX, ev.clientY) : null;
          if (hitDate) {
            scheduleTodoOnDate(item.id, hitDate, fromOccurrenceDate);
          } else if (
            !fromCalendarBar &&
            fromIdx >= 0 &&
            latestToIdx >= 0 &&
            latestToIdx !== fromIdx
          ) {
            const targetId = groupMetrics[latestToIdx]?.id;
            if (targetId) {
              reorderTodoItem(
                item.id,
                targetId,
                latestToIdx < fromIdx ? "before" : "after"
              );
            }
          }
          setTimeout(() => {
            suppressNextBarClickRef.current = false;
          }, 60);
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
    [calendarExpanded, reorderTodoItem, scheduleTodoOnDate]
  );

  const submitNewTodo = () => {
    const title = newTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    const activeCatId = categoryFilter.startsWith("cat:")
      ? categoryFilter.slice(4)
      : undefined;
    const shouldDefaultToday =
      categoryFilter === "today" || categoryFilter === "scheduled";
    const isPinnedNew = categoryFilter === "important";
    const resolvedStart = quickDateMatch?.startDate ?? (shouldDefaultToday ? todayKey : undefined);
    const resolvedReminder = quickDateMatch?.reminderAt;

    updateData((prev) => {
      const groupOrders = prev.todos
        .filter((t) => !t.done && !t.calendarOnly && t.pinned === isPinnedNew)
        .map((t) => t.sortOrder)
        .filter((v): v is number => typeof v === "number");
      const nextSortOrder =
        groupOrders.length > 0 ? Math.min(...groupOrders) - 10 : undefined;

      const created: TodoItem = {
        id: generateId("todo"),
        title,
        done: false,
        pinned: isPinnedNew,
        createdAt: now,
        updatedAt: now,
        startDate: resolvedStart,
        endDate: resolvedStart,
        reminderAt: resolvedReminder,
        reminderFired: false,
        calendarOnly: false,
        categoryId: activeCatId,
        sortOrder: nextSortOrder,
      };
      return {
        ...prev,
        todos: [created, ...prev.todos],
      };
    });
    setNewTitle("");
    setDismissedQuickMatch(null);
    setActiveTab("todo");
    if (resolvedStart && resolvedStart > todayKey && upcomingCollapsed) {
      setUpcomingCollapsed(false);
      try {
        localStorage.setItem("bbnote.upcomingCollapsed", "0");
      } catch {
        // ignore storage errors
      }
    }
  };

  const handleAddTodo = (e: React.FormEvent) => {
    e.preventDefault();
    submitNewTodo();
  };

  const handleUpdateTodoInline = (
    id: string,
    patch: Partial<Pick<TodoItem, "title" | "content" | "categoryId">>,
    debounceMs = 180
  ) => {
    const now = new Date().toISOString();
    updateData(
      (prev) => ({
        ...prev,
        todos: prev.todos.map((t) =>
          t.id === id ? { ...t, ...patch, updatedAt: now } : t
        ),
      }),
      debounceMs > 0 ? { debounceMs } : undefined
    );
  };

  const handleAddCategory = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const palette = ["#38BDF8", "#4ADE80", "#F59E0B", "#A78BFA", "#FB7185", "#2DD4BF"];
    const nextColor = palette[categories.length % palette.length];
    const created: TodoCategory = {
      id: generateId("cat"),
      name: trimmed,
      color: nextColor,
    };
    updateData((prev) => ({
      ...prev,
      categories: [...(prev.categories ?? []), created],
    }));
    setActiveTab("todo");
    setCategoryFilter(`cat:${created.id}`);
  };

  const handleRenameCategory = (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    updateData((prev) => ({
      ...prev,
      categories: (prev.categories ?? []).map((c) =>
        c.id === id ? { ...c, name: trimmed } : c
      ),
    }));
  };

  const handleDeleteCategory = (id: string) => {
    const currentData = dataRef.current;
    if (!currentData) return;
    const prevCategories = [...(currentData.categories ?? [])];
    const targetCat = prevCategories.find((c) => c.id === id);
    if (!targetCat) return;
    const affectedTodoIds = new Set(
      currentData.todos.filter((t) => t.categoryId === id).map((t) => t.id)
    );

    if (categoryFilter === `cat:${id}`) {
      setCategoryFilter("all");
    }

    updateData((prev) => ({
      ...prev,
      categories: (prev.categories ?? []).filter((c) => c.id !== id),
      todos: prev.todos.map((t) =>
        t.categoryId === id ? { ...t, categoryId: undefined } : t
      ),
    }));

    pushUndo(`已删除分类「${targetCat.name}」`, () => {
      updateData((prev) => ({
        ...prev,
        categories: prevCategories,
        todos: prev.todos.map((t) =>
          affectedTodoIds.has(t.id) ? { ...t, categoryId: id } : t
        ),
      }));
    });
  };

  const handleToggleDone = (id: string, occurrenceDate?: string) => {
    const currentData = dataRef.current;
    if (!currentData) return;
    const prevIndex = currentData.todos.findIndex((t) => t.id === id);
    if (prevIndex === -1) return;
    const prevItem = currentData.todos[prevIndex];
    const nowDate = new Date();
    const now = nowDate.toISOString();

    if (prevItem.recurrence) {
      const targetDate = occurrenceDate ?? getActiveOccurrenceDate(prevItem, todayKey);
      if (targetDate) {
        const existing = prevItem.completedDates ?? [];
        const alreadyDone = existing.includes(targetDate);
        const nextCompleted = alreadyDone
          ? existing.filter((d) => d !== targetDate)
          : [...existing, targetDate].sort();

        updateData((prev) => ({
          ...prev,
          todos: prev.todos.map((t) => {
            if (t.id !== id) return t;
            const nextItem: TodoItem = {
              ...t,
              completedDates: nextCompleted.length > 0 ? nextCompleted : undefined,
              updatedAt: now,
            };
            if (nextItem.recurrence?.reminderTime) {
              nextItem.reminderAt = computeNextRecurringReminderAt(nextItem, nowDate, false);
              nextItem.reminderFired = false;
            }
            return nextItem;
          }),
        }));

        pushUndo(
          alreadyDone
            ? `已取消完成（${targetDate.slice(5)}）`
            : `已完成本次（${targetDate.slice(5)}）`,
          () => restoreTodoSnapshot(prevItem, prevIndex)
        );
        return;
      }
    }

    const nextDone = !prevItem.done;
    updateData((prev) => ({
      ...prev,
      todos: prev.todos.map((t) =>
        t.id === id
          ? {
              ...t,
              done: nextDone,
              completedAt: nextDone ? now : undefined,
              updatedAt: now,
            }
          : t
      ),
    }));
    const shortTitle =
      prevItem.title.length > 14 ? `${prevItem.title.slice(0, 14)}…` : prevItem.title;
    pushUndo(
      nextDone ? `已完成「${shortTitle}」` : `已恢复「${shortTitle}」`,
      () => restoreTodoSnapshot(prevItem, prevIndex)
    );
  };

  const handleCheckCircleClick = (item: TodoItem) => {
    // Restoring from Done is instant; completing plays a brief 220ms check + strikethrough animation
    if (item.done) {
      handleToggleDone(item.id);
      return;
    }
    if (completingIds[item.id]) return;
    if (expandedTodoId === item.id) {
      flushPendingSave();
      setExpandedTodoId(null);
    }
    setCompletingIds((prev) => ({ ...prev, [item.id]: true }));
    const timer = window.setTimeout(() => {
      delete completingTimersRef.current[item.id];
      setCompletingIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      handleToggleDone(item.id);
    }, 220);
    completingTimersRef.current[item.id] = timer;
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
    const currentData = dataRef.current;
    if (!currentData) return;
    const prevIndex = currentData.todos.findIndex((t) => t.id === id);
    if (prevIndex === -1) return;
    const prevItem = currentData.todos[prevIndex];

    if (completingTimersRef.current[id]) {
      window.clearTimeout(completingTimersRef.current[id]);
      delete completingTimersRef.current[id];
      setCompletingIds((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }

    if (expandedTodoId === id) {
      flushPendingSave();
      setExpandedTodoId(null);
    }

    updateData((prev) => ({
      ...prev,
      todos: prev.todos.filter((t) => t.id !== id),
    }));

    const shortTitle =
      prevItem.title.length > 14 ? `${prevItem.title.slice(0, 14)}…` : prevItem.title;
    pushUndo(`已删除「${shortTitle}」`, () => restoreTodoSnapshot(prevItem, prevIndex));
  };

  const handleClearSchedule = (id: string) => {
    const currentData = dataRef.current;
    if (!currentData) return;
    const prevIndex = currentData.todos.findIndex((t) => t.id === id);
    if (prevIndex === -1) return;
    const prevItem = currentData.todos[prevIndex];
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
              recurrence: undefined,
              completedDates: undefined,
              excludedDates: undefined,
              updatedAt: now,
            }
          : t
      ),
    }));

    pushUndo("已移出日历排程", () => restoreTodoSnapshot(prevItem, prevIndex));
  };

  const handleSkipOccurrence = (id: string, occurrenceDate: string) => {
    const currentData = dataRef.current;
    if (!currentData) return;
    const prevIndex = currentData.todos.findIndex((t) => t.id === id);
    if (prevIndex === -1) return;
    const prevItem = currentData.todos[prevIndex];
    const nowDate = new Date();
    const now = nowDate.toISOString();

    const existing = prevItem.excludedDates ?? [];
    if (existing.includes(occurrenceDate)) return;
    const nextExcluded = [...existing, occurrenceDate].sort();

    updateData((prev) => ({
      ...prev,
      todos: prev.todos.map((t) => {
        if (t.id !== id) return t;
        const nextItem: TodoItem = {
          ...t,
          excludedDates: nextExcluded,
          updatedAt: now,
        };
        if (nextItem.recurrence?.reminderTime) {
          nextItem.reminderAt = computeNextRecurringReminderAt(nextItem, nowDate, false);
          nextItem.reminderFired = false;
        }
        return nextItem;
      }),
    }));

    pushUndo(`已跳过 ${occurrenceDate.slice(5)} 这一天`, () =>
      restoreTodoSnapshot(prevItem, prevIndex)
    );
  };

  const openScheduleForTodo = (todo: TodoItem, occurrenceDate?: string) => {
    const draft = todoToDraft(todo, occurrenceDate);
    if (!draft.startDate) {
      const curToday = toDateKey(new Date());
      draft.startDate = curToday;
      draft.endDate = curToday;
    }
    setEventDraft(draft);
    setEventDialogOpen(true);
  };

  const openNewTodoDialog = useCallback(() => {
    const activeCatId = categoryFilter.startsWith("cat:")
      ? categoryFilter.slice(4)
      : "";
    const defaultDate =
      categoryFilter === "today" || categoryFilter === "scheduled" ? todayKey : "";
    setEventDraft({
      title: "",
      content: "",
      startDate: defaultDate,
      endDate: defaultDate,
      color: EVENT_COLORS[Math.floor(Math.random() * EVENT_COLORS.length)].value,
      reminderAt: "",
      reminderTime: "",
      pinned: categoryFilter === "important",
      done: false,
      calendarOnly: false,
      categoryId: activeCatId,
      repeatFrequency: "none",
      repeatInterval: 1,
      repeatWeekdays: [],
      repeatUntil: "",
      excludedDates: [],
    });
    setEventDialogOpen(true);
  }, [categoryFilter, todayKey]);

  const openNewCalendarEvent = (dateKey: string) => {
    const activeCatId = categoryFilter.startsWith("cat:")
      ? categoryFilter.slice(4)
      : "";
    setEventDraft({
      title: "",
      content: "",
      startDate: dateKey,
      endDate: dateKey,
      color: EVENT_COLORS[Math.floor(Math.random() * EVENT_COLORS.length)].value,
      reminderAt: "",
      reminderTime: "",
      pinned: false,
      done: false,
      calendarOnly: false,
      categoryId: activeCatId,
      repeatFrequency: "none",
      repeatInterval: 1,
      repeatWeekdays: [getIsoWeekday(dateKey)],
      repeatUntil: "",
      excludedDates: [],
    });
    setEventDialogOpen(true);
  };

  const handleSaveEvent = (draft: EventDraft) => {
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const normalizedContent = draft.content.trim() ? draft.content : undefined;
    const normalizedCategoryId = draft.categoryId || undefined;
    const safeInterval = Math.max(1, Math.min(99, Math.floor(draft.repeatInterval || 1)));
    const nextRecurrence: RecurrenceRule | undefined =
      draft.repeatFrequency !== "none" && draft.startDate
        ? {
            frequency: draft.repeatFrequency,
            interval:
              draft.repeatFrequency !== "workdays" && safeInterval > 1
                ? safeInterval
                : undefined,
            weekdays:
              draft.repeatFrequency === "weekly" && draft.repeatWeekdays.length > 0
                ? draft.repeatWeekdays
                : undefined,
            until:
              draft.repeatUntil && draft.repeatUntil >= draft.startDate
                ? draft.repeatUntil
                : undefined,
            reminderTime: draft.reminderTime || undefined,
          }
        : undefined;

    if (draft.id) {
      updateData((prev) => ({
        ...prev,
        todos: prev.todos.map((t) => {
          if (t.id !== draft.id) return t;
          const nextExcluded =
            nextRecurrence && draft.excludedDates.length > 0
              ? [...draft.excludedDates].sort()
              : undefined;
          const baseItem: TodoItem = {
            ...t,
            title: draft.title,
            content: normalizedContent,
            startDate: draft.startDate || undefined,
            endDate: draft.endDate || draft.startDate || undefined,
            color: draft.color,
            pinned: draft.pinned,
            done: nextRecurrence ? false : t.done,
            completedAt: nextRecurrence ? undefined : t.completedAt,
            calendarOnly: draft.calendarOnly,
            categoryId: normalizedCategoryId,
            recurrence: nextRecurrence,
            completedDates: nextRecurrence ? t.completedDates : undefined,
            excludedDates: nextExcluded,
            updatedAt: now,
          };

          if (nextRecurrence) {
            baseItem.reminderAt = nextRecurrence.reminderTime
              ? computeNextRecurringReminderAt(baseItem, nowDate, true)
              : undefined;
            baseItem.reminderFired = false;
          } else {
            const reminderChanged = (t.reminderAt || "") !== draft.reminderAt;
            baseItem.reminderAt = draft.reminderAt || undefined;
            baseItem.reminderFired = reminderChanged ? false : t.reminderFired;
          }
          return baseItem;
        }),
      }));
    } else {
      const created: TodoItem = {
        id: generateId("todo"),
        title: draft.title,
        content: normalizedContent,
        done: false,
        pinned: draft.pinned,
        createdAt: now,
        updatedAt: now,
        startDate: draft.startDate || undefined,
        endDate: draft.endDate || draft.startDate || undefined,
        color: draft.color,
        reminderAt: nextRecurrence ? undefined : draft.reminderAt || undefined,
        reminderFired: false,
        calendarOnly: draft.calendarOnly,
        categoryId: normalizedCategoryId,
        recurrence: nextRecurrence,
      };
      if (nextRecurrence?.reminderTime) {
        created.reminderAt = computeNextRecurringReminderAt(created, nowDate, true);
      }
      updateData((prev) => ({
        ...prev,
        todos: [created, ...prev.todos],
      }));
    }
  };

  // In-window keyboard shortcuts (Ctrl+N new todo, Ctrl+1/2/3 calendar views, Esc collapse)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && !e.altKey && key === "n") {
        e.preventDefault();
        if (e.shiftKey) {
          openNewTodoDialog();
        } else {
          setActiveTab("todo");
          setTodoSidebarHidden(false);
          setTimeout(() => addInputRef.current?.focus(), 20);
        }
        return;
      }

      if (mod && !e.shiftKey && !e.altKey && calendarExpanded) {
        if (key === "1") {
          e.preventDefault();
          const now = new Date();
          const curToday = toDateKey(now);
          setViewYear(now.getFullYear());
          setViewMonth(now.getMonth() + 1);
          setWeekAnchorKey(curToday);
          setCalView("day");
          return;
        }
        if (key === "2") {
          e.preventDefault();
          setCalView("week");
          return;
        }
        if (key === "3") {
          e.preventDefault();
          setCalView("month");
          return;
        }
      }

      if (e.key === "Escape" && expandedTodoId) {
        e.preventDefault();
        flushPendingSave();
        setExpandedTodoId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [calendarExpanded, expandedTodoId, flushPendingSave, openNewTodoDialog]);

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
    return (
      <div className="widget-shell" style={{ alignItems: "center", justifyContent: "center", gap: 10 }}>
        {initError ? (
          <>
            <div className="todo-empty" style={{ padding: "8px 16px" }}>
              初始化失败：{initError}
            </div>
            <button type="button" className="todo-confirm-btn" onClick={retryInit}>
              重新加载
            </button>
          </>
        ) : (
          <div className="todo-empty">正在加载小冰贴…</div>
        )}
      </div>
    );
  }

  // Dynamically compute visible bar lanes from measured grid height so bars never spill across rows
  const effectiveGridH = gridBodyHeight > 0 ? gridBodyHeight : 366;
  const monthRowH = effectiveGridH / 6;
  const monthAvailH = Math.max(18, monthRowH - 24);
  const monthFullLanes = Math.max(1, Math.floor((monthAvailH + 2) / 18));
  const monthOverflowLanes = Math.max(1, Math.floor((monthAvailH - 16 + 2) / 18));
  const weekMaxLanes = Math.max(2, Math.floor((Math.max(30, effectiveGridH - 32) + 4) / 26));

  const snowEnabled = data.settings.snowEffect !== false;
  const hasUpcomingSplit = activeTab === "todo" && upcomingTodos.length > 0;

  const renderTodoRow = (item: TodoItem, zone: "current" | "upcoming" | "done") => {
    const isRecurring = Boolean(item.recurrence && item.startDate);
    const activeOccDate = isRecurring
      ? getActiveOccurrenceDate(item, todayKey)
      : item.startDate;
    const spanDays = getEffectiveSpanDays(item);
    const effectiveEnd =
      activeOccDate && spanDays > 0 ? addDaysToKey(activeOccDate, spanDays) : activeOccDate;
    const badge = activeOccDate
      ? getCountdownBadge(activeOccDate, effectiveEnd || undefined, item.done)
      : null;
    const repeatSummary = isRecurring
      ? formatRecurrenceSummary(item.recurrence, item.startDate)
      : "";
    const isExpanded = expandedTodoId === item.id;
    const isCompleting = Boolean(completingIds[item.id]);
    const isDraggingThis = activeDrag?.todoId === item.id;
    const itemCategory = item.categoryId ? categoryMap.get(item.categoryId) : undefined;
    const showCategoryChip =
      Boolean(itemCategory) &&
      (!categoryFilter.startsWith("cat:") || activeTab === "done");
    const firstContentLine = item.content
      ?.trim()
      .split(/\r?\n/)
      .find((l) => l.trim())
      ?.trim();
    const expandedUrls = isExpanded
      ? extractUrls(`${item.title}\n${item.content || ""}`)
      : [];

    let reorderShiftY = 0;
    const isReorderSlot = Boolean(
      zone === "current" && reorderPreview && reorderPreview.draggedId === item.id
    );
    if (zone === "current" && reorderPreview) {
      const idx = reorderPreview.groupIds.indexOf(item.id);
      if (idx >= 0) {
        const { fromIdx: fIdx, toIdx: tIdx, shiftPx: sPx } = reorderPreview;
        if (idx === fIdx) {
          reorderShiftY = (tIdx - fIdx) * sPx;
        } else if (fIdx < tIdx && idx > fIdx && idx <= tIdx) {
          reorderShiftY = -sPx;
        } else if (fIdx > tIdx && idx >= tIdx && idx < fIdx) {
          reorderShiftY = sPx;
        }
      }
    }

    return (
      <div
        key={item.id}
        data-todo-id={item.id}
        data-todo-zone={zone}
        data-todo-pinned={item.pinned ? "1" : "0"}
        className={`todo-row ${item.done ? "is-done" : ""} ${
          zone === "upcoming" ? "is-upcoming" : ""
        } ${isCompleting ? "is-completing" : ""} ${
          isDraggingThis ? "is-dragging" : ""
        } ${isReorderSlot ? "is-reorder-slot" : ""} ${
          isExpanded ? "is-expanded" : ""
        }`}
        style={
          reorderShiftY !== 0
            ? { transform: `translate3d(0, ${reorderShiftY}px, 0)` }
            : undefined
        }
      >
        <button
          type="button"
          className={`todo-check-circle ${item.done || isCompleting ? "is-checked" : ""}`}
          title={
            isRecurring && activeOccDate
              ? `一键完成本次（${activeOccDate.slice(5)}）并进入下一期`
              : item.done
                ? "点击恢复至 Todo List"
                : "一键标记完成（移入 Done）"
          }
          aria-label={item.done ? "恢复至 Todo List" : "标记完成"}
          onClick={(e) => {
            e.stopPropagation();
            if (e.detail > 0) e.currentTarget.blur();
            handleCheckCircleClick(item);
          }}
        >
          <Check size={10} strokeWidth={3} />
        </button>

        <div
          className="todo-content"
          onPointerDown={(e) => {
            if (!item.done && !isExpanded) {
              beginPointerDrag(item, e, 8, false, undefined, zone === "current");
            }
          }}
          onClick={(e) => {
            if (suppressNextBarClickRef.current) return;
            if ((e.target as HTMLElement).closest("input, textarea, button, select")) {
              return;
            }
            if (isExpanded) {
              flushPendingSave();
              setExpandedTodoId(null);
            } else {
              if (expandedTodoId) flushPendingSave();
              setExpandedTodoId(item.id);
            }
          }}
        >
          {isExpanded ? (
            <div className="todo-detail-panel">
              <AutoGrowTitle
                className="todo-detail-title"
                value={item.title}
                placeholder="Todo 标题…"
                onChangeValue={(title) => handleUpdateTodoInline(item.id, { title })}
                onEnter={() => {
                  flushPendingSave();
                  setExpandedTodoId(null);
                }}
                onBlur={flushPendingSave}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    flushPendingSave();
                    setExpandedTodoId(null);
                  }
                }}
              />
              <textarea
                className="todo-detail-textarea scroller"
                rows={3}
                value={item.content ?? ""}
                placeholder="填写详细内容、备注或网址链接（Enter 确定，Shift+Enter 换行）…"
                autoFocus={!item.content}
                onChange={(e) =>
                  handleUpdateTodoInline(item.id, { content: e.target.value })
                }
                onBlur={flushPendingSave}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    flushPendingSave();
                    setExpandedTodoId(null);
                    return;
                  }
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    flushPendingSave();
                    setExpandedTodoId(null);
                  }
                }}
              />
              {expandedUrls.length > 0 && (
                <div className="note-links-strip" style={{ marginTop: 2 }}>
                  {expandedUrls.map((url) => (
                    <button
                      key={url}
                      type="button"
                      className="detected-link-btn"
                      title={`打开链接: ${url}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openExternalUrl(url);
                      }}
                    >
                      <ExternalLink size={11} />
                      <span>{url.replace(/^https?:\/\//, "")}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="todo-detail-footer">
                <span className="todo-detail-meta">
                  <select
                    aria-label="所属分类"
                    className="todo-detail-cat-select"
                    value={item.categoryId || ""}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) =>
                      handleUpdateTodoInline(
                        item.id,
                        { categoryId: e.target.value || undefined },
                        0
                      )
                    }
                  >
                    <option value="">无分类</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </span>
                <div className="todo-detail-btns">
                  <button
                    type="button"
                    className="todo-mini-link"
                    onClick={(e) => {
                      e.stopPropagation();
                      flushPendingSave();
                      openScheduleForTodo(item);
                    }}
                  >
                    排程 / 重复
                  </button>
                  <button
                    type="button"
                    className="todo-confirm-btn"
                    title="保存并收起（Enter）"
                    onClick={(e) => {
                      e.stopPropagation();
                      flushPendingSave();
                      setExpandedTodoId(null);
                    }}
                  >
                    确定
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="todo-title-line">
                <span className="todo-title">{item.title}</span>
                {showCategoryChip && itemCategory && (
                  <span className="todo-cat-badge">
                    <span
                      className="todo-cat-dot"
                      style={{ backgroundColor: itemCategory.color || "#38bdf8" }}
                    />
                    {itemCategory.name}
                  </span>
                )}
                {isRecurring && (
                  <span className="todo-repeat-badge" title={`重复：${repeatSummary}`}>
                    <Repeat size={10} />
                  </span>
                )}
                {badge ? (
                  <span className={`countdown-pill variant-${badge.variant}`}>
                    {badge.text}
                  </span>
                ) : isRecurring && !activeOccDate ? (
                  <span className="countdown-pill variant-future">已结束</span>
                ) : null}
                {item.reminderAt && !item.done && !item.reminderFired && (
                  <span
                    className="reminder-mini"
                    title={
                      item.recurrence?.reminderTime
                        ? `周期提醒：每次 ${item.recurrence.reminderTime}`
                        : `提醒：${item.reminderAt.replace("T", " ")}`
                    }
                  >
                    <Bell size={11} />
                  </span>
                )}
              </div>
              {firstContentLine && (
                <div className="todo-content-preview" title={item.content}>
                  {firstContentLine}
                </div>
              )}
            </>
          )}
        </div>

        {!isExpanded && (
          <div className="todo-row-right">
            <div className="todo-inline-hover-btns">
              {!item.done && (
                <button
                  type="button"
                  className="circle-action act-schedule"
                  title="设置日期 / 周期重复 / 提醒"
                  aria-label="排程与重复"
                  onClick={(e) => {
                    e.stopPropagation();
                    openScheduleForTodo(item);
                  }}
                >
                  <Calendar size={11} />
                </button>
              )}
              <button
                type="button"
                className="circle-action act-delete"
                title="删除"
                aria-label="删除 Todo"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDeleteTodo(item.id);
                }}
              >
                <X size={12} strokeWidth={2.6} />
              </button>
            </div>

            {!item.done && (
              <button
                type="button"
                className={`todo-star-btn ${item.pinned ? "is-starred" : ""}`}
                title={item.pinned ? "取消重要标星" : "标为重要（置顶）"}
                aria-label="切换重要标星"
                aria-pressed={item.pinned}
                onClick={(e) => {
                  e.stopPropagation();
                  if (e.detail > 0) e.currentTarget.blur();
                  handleTogglePin(item.id);
                }}
              >
                <Star
                  size={13}
                  fill={item.pinned ? "currentColor" : "none"}
                  strokeWidth={2}
                />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`widget-stage ${snowEnabled ? "has-snow-roof" : ""}`}>
      <RoofSnowBank enabled={snowEnabled} wide={calendarExpanded} />
      <div className={`widget-shell ${locked ? "is-locked" : ""}`}>
        <TopResizeHandles enabled={!locked && snowEnabled} />
        <SnowOverlay
          enabled={snowEnabled}
          variant="header"
          density={calendarExpanded ? "wide" : "compact"}
        />
        <div
          ref={bodyRef}
        className={`todo-cal-body ${calendarExpanded ? "is-expanded" : ""} ${
          calendarExpanded && todoSidebarHidden ? "todo-hidden" : ""
        }`}
        style={{ "--todo-pane-width": `${todoPaneWidth}px` } as React.CSSProperties}
      >
        {/* Left Column: Todo List / Done + Collapsible Category Drawer */}
        <section className="todo-column" aria-label="Todo List">
          <CategoryDrawer
            open={drawerOpen}
            activeFilter={categoryFilter}
            categories={categories}
            counts={categoryCounts}
            onSelectFilter={(filter) => {
              setCategoryFilter(filter);
              setActiveTab("todo");
            }}
            onClose={() => setDrawerOpen(false)}
            onAddCategory={handleAddCategory}
            onRenameCategory={handleRenameCategory}
            onDeleteCategory={handleDeleteCategory}
          />

          <header
            className={`widget-header ${locked ? "is-locked" : ""}`}
            onMouseDown={handleHeaderMouseDown}
          >
            <div className="header-tabs">
              <button
                type="button"
                className={`icon-btn drawer-menu-btn ${drawerOpen ? "is-active" : ""}`}
                title="展开分类抽屉"
                aria-label="展开分类抽屉"
                aria-expanded={drawerOpen}
                onClick={() => setDrawerOpen((o) => !o)}
              >
                <Menu size={15} />
              </button>
              <button
                type="button"
                className={`tab-btn ${activeTab === "todo" ? "is-active" : ""}`}
                title={
                  activeTab === "todo"
                    ? "点击切换分类视图"
                    : `切回 ${activeFilterLabel}`
                }
                onClick={() => {
                  if (activeTab === "todo") {
                    setDrawerOpen((o) => !o);
                  } else {
                    setActiveTab("todo");
                  }
                }}
              >
                {activeFilterLabel}
              </button>
              <button
                type="button"
                className={`tab-btn ${activeTab === "done" ? "is-active" : ""}`}
                onClick={() => {
                  setDrawerOpen(false);
                  setActiveTab("done");
                }}
              >
                Done
              </button>
            </div>

            <div className="header-actions">
              <button
                type="button"
                className="icon-btn"
                title="新建详细 Todo / 日程（支持内容、分类、排程与重复）"
                aria-label="新建详细 Todo"
                onClick={openNewTodoDialog}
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
                  <span className="header-widgets-pair" data-tour="header-widgets">
                    <button
                      type="button"
                      className={`icon-btn ${notesVisible ? "is-active" : ""}`}
                      title={notesVisible ? "关闭便签窗口" : "打开便签窗口"}
                      aria-label={notesVisible ? "关闭便签窗口" : "打开便签窗口"}
                      aria-pressed={notesVisible}
                      onClick={() => toggleWindowVisible("notes", !notesVisible)}
                    >
                      <StickyNote size={14} />
                    </button>
                    <button
                      type="button"
                      className={`icon-btn ${weatherVisible ? "is-active" : ""}`}
                      title={weatherVisible ? "关闭时钟与天气窗口" : "打开时钟与天气窗口"}
                      aria-label={weatherVisible ? "关闭时钟与天气窗口" : "打开时钟与天气窗口"}
                      aria-pressed={weatherVisible}
                      onClick={() => toggleWindowVisible("weather-clock", !weatherVisible)}
                    >
                      <CloudSun size={14} />
                    </button>
                  </span>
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
                    data-tour="settings-btn"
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
          {activeTab === "todo" && (
            <form className="todo-add-form" data-tour="todo-add" onSubmit={handleAddTodo}>
              <AutoGrowTitle
                ref={addInputRef}
                className="todo-add-input"
                value={newTitle}
                placeholder={
                  categoryFilter === "all"
                    ? "快速添加 Todo（支持“明天 15:00”自动排期）…"
                    : `添加到「${activeFilterLabel}」，按 Enter…`
                }
                onChangeValue={setNewTitle}
                onEnter={submitNewTodo}
              />
            </form>
          )}

          {activeTab === "todo" && quickDateMatch && (
            <div className="quick-date-preview-row">
              <span className="quick-date-pill">
                <Calendar size={11} />
                <span>自动排期：{quickDateMatch.label}</span>
                {quickDateMatch.reminderAt && <Bell size={10} />}
                <button
                  type="button"
                  className="quick-date-dismiss"
                  title="忽略本次时间识别，仅存为普通待办"
                  aria-label="取消本次自动排期"
                  onClick={() => setDismissedQuickMatch(quickDateMatch.matchedText)}
                >
                  <X size={10} />
                </button>
              </span>
            </div>
          )}

          {/* Todo Rows (Microsoft To Do style: left circle check + right star) */}
          <div
            ref={todoListRef}
            data-tour="todo-list"
            className={`todo-list scroller ${reorderPreview ? "is-reordering" : ""}`}
            onDoubleClick={(e) => {
              if (activeTab !== "todo") return;
              if (
                (e.target as HTMLElement).closest(
                  ".todo-row, .todo-upcoming-divider, button, input, textarea, select, a"
                )
              ) {
                return;
              }
              if (expandedTodoId) {
                flushPendingSave();
                setExpandedTodoId(null);
              }
              addInputRef.current?.focus();
            }}
          >
            {todoList.length === 0 ? (
              <div className="todo-empty">
                {activeTab === "todo"
                  ? categoryFilter === "all"
                    ? "暂无 Todo，在上方输入标题按回车即可快速记录"
                    : `「${activeFilterLabel}」下暂无未完成项`
                  : "暂无已完成项"}
              </div>
            ) : hasUpcomingSplit ? (
              <>
                {currentTodos.length > 0 ? (
                  currentTodos.map((item) => renderTodoRow(item, "current"))
                ) : (
                  <div className="todo-section-clear">今日待办已清 ✨</div>
                )}

                <button
                  type="button"
                  className={`todo-upcoming-divider ${
                    upcomingCollapsed ? "is-collapsed" : ""
                  }`}
                  aria-expanded={!upcomingCollapsed}
                  title={upcomingCollapsed ? "展开后续排期" : "折叠后续排期"}
                  onClick={toggleUpcomingCollapsed}
                >
                  <span className="todo-upcoming-label">后续排期</span>
                  <span className="todo-upcoming-count">· {upcomingTodos.length}</span>
                  <span className="todo-upcoming-line" aria-hidden="true" />
                  <ChevronDown size={13} className="todo-upcoming-chevron" />
                </button>
                {!upcomingCollapsed &&
                  upcomingTodos.map((item) => renderTodoRow(item, "upcoming"))}
              </>
            ) : (
              todoList.map((item) =>
                renderTodoRow(item, activeTab === "done" ? "done" : "current")
              )
            )}
          </div>

          {calendarExpanded && activeTab === "todo" && (
            <div className="todo-drag-hint">点圆圈完成 · 上下拖排序 · 拖到日历排程</div>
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
                <span className="header-widgets-pair" data-tour="header-widgets">
                  <button
                    type="button"
                    className={`icon-btn ${notesVisible ? "is-active" : ""}`}
                    title={notesVisible ? "关闭便签窗口" : "打开便签窗口"}
                    aria-label={notesVisible ? "关闭便签窗口" : "打开便签窗口"}
                    aria-pressed={notesVisible}
                    onClick={() => toggleWindowVisible("notes", !notesVisible)}
                  >
                    <StickyNote size={14} />
                  </button>
                  <button
                    type="button"
                    className={`icon-btn ${weatherVisible ? "is-active" : ""}`}
                    title={weatherVisible ? "关闭时钟与天气窗口" : "打开时钟与天气窗口"}
                    aria-label={weatherVisible ? "关闭时钟与天气窗口" : "打开时钟与天气窗口"}
                    aria-pressed={weatherVisible}
                    onClick={() => toggleWindowVisible("weather-clock", !weatherVisible)}
                  >
                    <CloudSun size={14} />
                  </button>
                </span>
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
                      可从左侧按住圆点拖入 Todo，或双击此处快速新建
                    </div>
                  ) : (
                    singleDayDetail.items.map((occ) => {
                      const item = occ.todo;
                      const barColor = item.color || (item.pinned ? "#F59E0B" : "#0EA5E9");
                      const isMultiDay = occ.endDate > occ.startDate;
                      const repeatSummary = occ.isRecurring
                        ? formatRecurrenceSummary(item.recurrence, item.startDate)
                        : "";
                      const firstLine = item.content
                        ?.trim()
                        .split(/\r?\n/)
                        .find((l) => l.trim())
                        ?.trim();
                      const reminderDisplay = occ.isRecurring
                        ? item.recurrence?.reminderTime
                        : item.reminderAt?.replace("T", " ");

                      return (
                        <div
                          key={occ.occurrenceKey}
                          className={`day-event-card ${occ.done ? "is-done" : ""}`}
                          onClick={() =>
                            openScheduleForTodo(item, occ.isRecurring ? occ.startDate : undefined)
                          }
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
                              background: occ.done ? "#22c55e" : "rgba(255,255,255,0.14)",
                            }}
                            title={
                              occ.done
                                ? occ.isRecurring
                                  ? "取消当天完成"
                                  : "恢复未完成"
                                : occ.isRecurring
                                  ? "标记当天完成"
                                  : "标记完成"
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleDone(item.id, occ.isRecurring ? occ.startDate : undefined);
                            }}
                          >
                            <Check size={11} strokeWidth={2.8} />
                          </button>
                          <div className="day-event-body">
                            <div className="day-event-title">
                              <span>{item.title}</span>
                              {occ.isRecurring && (
                                <span
                                  className="todo-repeat-badge"
                                  title={`重复：${repeatSummary}`}
                                >
                                  <Repeat size={10} />
                                </span>
                              )}
                            </div>
                            {firstLine && (
                              <div className="day-event-preview" title={item.content}>
                                {firstLine}
                              </div>
                            )}
                            <div className="day-event-meta">
                              {isMultiDay && (
                                <span>
                                  {occ.startDate.slice(5)} ~ {occ.endDate.slice(5)}
                                </span>
                              )}
                              {repeatSummary && <span>{repeatSummary}</span>}
                              {reminderDisplay && (
                                <span className="reminder-mini" style={{ marginLeft: 0 }}>
                                  <Bell size={11} />
                                  {reminderDisplay}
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

                <div ref={calGridBodyRef} className="cal-grid-body">
                  {calendarWeeks.map((week, wi) => {
                    const weekVisibleLanes =
                      calView === "week"
                        ? weekMaxLanes
                        : week.maxLanes > monthFullLanes
                          ? monthOverflowLanes
                          : monthFullLanes;
                    const visibleSegments = week.segments.filter((s) => s.lane < weekVisibleLanes);
                    const overflowByCol = [0, 0, 0, 0, 0, 0, 0];
                    for (const seg of week.segments) {
                      if (seg.lane >= weekVisibleLanes) {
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
                                  <span
                                    className={`cal-lunar ${
                                      day.festivalTag
                                        ? "is-festival"
                                        : day.isSolarTerm
                                          ? "is-jieqi"
                                          : ""
                                    }`}
                                    title={
                                      day.festivalTag
                                        ? `${day.festivalTag} · ${day.lunarLabel}`
                                        : day.lunarLabel
                                    }
                                  >
                                    {day.festivalTag || day.lunarLabel}
                                  </span>
                                </div>

                                {hiddenCount > 0 && (
                                  <button
                                    type="button"
                                    className="cal-overflow-more"
                                    title={`还有 ${hiddenCount} 条日程，点击展开当日全部`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const cell = (e.currentTarget.closest(
                                        ".cal-day-cell"
                                      ) || e.currentTarget) as HTMLElement;
                                      setOverflowPopover({
                                        dateKey: day.dateKey,
                                        rect: cell.getBoundingClientRect(),
                                      });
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
                          {visibleSegments.map((seg) => {
                            const repeatHint = seg.isRecurring
                              ? ` · ${formatRecurrenceSummary(seg.todo.recurrence, seg.todo.startDate)}`
                              : "";
                            const remHint = seg.isRecurring
                              ? seg.todo.recurrence?.reminderTime
                                ? ` (每次 ${seg.todo.recurrence.reminderTime} 提醒)`
                                : ""
                              : seg.todo.reminderAt
                                ? ` (提醒: ${seg.todo.reminderAt.replace("T", " ")})`
                                : "";
                            return (
                              <div
                                key={`${seg.occurrenceKey}-${seg.startCol}`}
                                className={`cal-event-bar ${seg.done ? "is-done" : ""} ${
                                  seg.continuesLeft ? "continues-left" : ""
                                } ${seg.continuesRight ? "continues-right" : ""}`}
                                style={{
                                  gridColumn: `${seg.startCol + 1} / span ${seg.span}`,
                                  gridRow: seg.lane + 1,
                                  backgroundColor: seg.color,
                                }}
                                title={`${seg.todo.title}${repeatHint}${remHint}`}
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  beginPointerDrag(
                                    seg.todo,
                                    e,
                                    5,
                                    true,
                                    seg.isRecurring ? seg.occurrenceStartDate : seg.todo.startDate
                                  );
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (suppressNextBarClickRef.current) return;
                                  openScheduleForTodo(
                                    seg.todo,
                                    seg.isRecurring ? seg.occurrenceStartDate : undefined
                                  );
                                }}
                              >
                                {seg.isRecurring ? (
                                  <Repeat size={9} className="cal-repeat-icon" />
                                ) : (
                                  <span className="cal-event-dot" />
                                )}
                                <span className="cal-event-label">{seg.todo.title}</span>
                              </div>
                            );
                          })}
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

      {/* Floating drag ghost: lifted glass slider card in Todo reorder mode, compact pill over Calendar */}
      {activeDrag &&
        (!activeDrag.isOutsideList ? (
          <div
            className="todo-drag-slider"
            style={{
              left:
                activeDrag.cardLeft +
                Math.max(-14, Math.min(14, activeDrag.x - (activeDrag.cardLeft + activeDrag.offsetX))),
              top: activeDrag.y - activeDrag.offsetY,
              width: activeDrag.cardWidth,
              minHeight: activeDrag.cardHeight,
            }}
          >
            <span className="todo-drag-slider-circle" />
            <span className="todo-drag-slider-title">{activeDrag.title}</span>
            {activeDrag.pinned && (
              <Star
                size={13}
                className="todo-drag-slider-star"
                fill="currentColor"
                strokeWidth={2}
              />
            )}
          </div>
        ) : (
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
        ))}

      {/* Inline Month-view +N Day Overflow Popover */}
      <DayOverflowPopover
        detail={overflowDayDetail}
        anchorRect={overflowPopover?.rect ?? null}
        onClose={() => setOverflowPopover(null)}
        onToggleDone={handleToggleDone}
        onEditOccurrence={openScheduleForTodo}
        onAddEventOnDate={openNewCalendarEvent}
        onOpenDayView={(dateKey, year, month) => {
          setWeekAnchorKey(dateKey);
          setViewYear(year);
          setViewMonth(month);
          setCalView("day");
        }}
      />

      {/* Event / Schedule Dialog */}
      <EventDialog
        open={eventDialogOpen}
        draft={eventDraft}
        categories={categories}
        onClose={() => setEventDialogOpen(false)}
        onSave={handleSaveEvent}
        onDelete={handleDeleteTodo}
        onClearSchedule={handleClearSchedule}
        onSkipOccurrence={handleSkipOccurrence}
        onToggleCompleteNow={handleToggleDone}
      />

      {/* Settings Dialog */}
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={data.settings}
        dataDir={dataDir}
        isCustomDataDir={isCustomDataDir}
        autostartEnabled={autostartEnabled}
        notesVisible={notesVisible}
        weatherVisible={weatherVisible}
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
        onToggleNotesVisible={(visible) => toggleWindowVisible("notes", visible)}
        onToggleWeatherVisible={(visible) => toggleWindowVisible("weather-clock", visible)}
        onChangeDataDir={updateDataDir}
        onExportBackup={exportBackup}
        onImportBackup={importBackup}
        onResetPositions={resetPositions}
        onReplayTour={handleReplayTour}
      />

      <FeatureTour
        windowKey="todo"
        steps={TODO_TOUR_STEPS}
        ready={!loading && !settingsOpen && !eventDialogOpen && !drawerOpen}
        replayNonce={tourReplayNonce}
      />

      <UndoToast
        toast={undoToast}
        onUndo={triggerUndo}
        onDismiss={dismissUndo}
        onMouseEnter={pauseUndoTimer}
        onMouseLeave={resumeUndoTimer}
      />

      {pendingUpdate && !undoToast && (
        <div className="update-banner-toast" role="status" aria-live="polite">
          <span className="update-banner-text">
            {bannerInstalling
              ? bannerPct !== null
                ? `正在更新 v${pendingUpdate.version} (${bannerPct}%)…`
                : `正在下载更新 v${pendingUpdate.version}…`
              : `发现新版本 v${pendingUpdate.version}`}
          </span>
          {!bannerInstalling && (
            <>
              <button
                type="button"
                className="todo-confirm-btn"
                style={{ height: 22, padding: "0 9px", fontSize: 11 }}
                onClick={async () => {
                  setBannerInstalling(true);
                  setBannerPct(0);
                  try {
                    await installAppUpdate(pendingUpdate, (pct) => setBannerPct(pct));
                  } catch {
                    setBannerInstalling(false);
                    setSettingsOpen(true);
                  }
                }}
              >
                立即更新
              </button>
              <button
                type="button"
                className="undo-toast-close"
                aria-label="稍后提醒"
                onClick={() => setPendingUpdate(null)}
              >
                <X size={13} />
              </button>
            </>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
