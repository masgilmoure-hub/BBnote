import { useCallback, useEffect, useRef, useState } from "react";
import {
  changeDataDir,
  exportBackupToPath,
  fetchBootstrap,
  getAutostartStatus,
  importBackupFromPath,
  isTauriEnv,
  persistData,
  resetWindowPositions,
  setAutostart,
  setWindowAlwaysOnTop,
  setWindowLocked,
  setWindowVisible,
  subscribeConfigUpdated,
  subscribeDataUpdated,
  subscribeOpenSettings,
  subscribeWindowStateUpdated,
  toggleCalendarExpanded,
  toggleNotesExpanded,
} from "../api/bridge";
import type { BbnoteData, BootstrapPayload, FontSizeOption, WindowLocalState } from "../types/bbnote";
import { toDateKey } from "../utils/date";

const FONT_SCALE_MAP: Record<FontSizeOption, string> = {
  sm: "12.5px",
  md: "13.5px",
  lg: "15px",
};

function applyThemeTokens(opacity: number, fontSize: FontSizeOption) {
  const root = document.documentElement;
  const clamped = Math.max(0, Math.min(0.95, opacity));
  // Smooth linear mapping across full 0%..95% range (no flat dead zone)
  const overlayOpacity = 0.56 + (clamped / 0.95) * 0.28;
  root.style.setProperty("--bg-opacity", clamped.toFixed(2));
  root.style.setProperty("--overlay-opacity", overlayOpacity.toFixed(2));
  root.style.setProperty("--border-opacity", Math.max(0.08, clamped * 0.22).toFixed(2));
  root.style.setProperty("--base-font-size", FONT_SCALE_MAP[fontSize] || "13.5px");
}

function createMockBootstrap(): BootstrapPayload {
  const now = new Date();
  const iso = now.toISOString();
  const today = toDateKey(now);
  return {
    data: {
      version: 1,
      updatedAt: iso,
      todos: [
        {
          id: "mock-1",
          title: "欢迎使用小冰贴（浏览器预览模式）",
          done: false,
          pinned: true,
          createdAt: iso,
          updatedAt: iso,
          startDate: today,
          endDate: today,
          color: "#F59E0B",
          reminderFired: false,
          calendarOnly: false,
        },
      ],
      notes: [
        {
          id: "note-mock-1",
          title: "小冰贴小记事本使用提示",
          content: "核心排版\n点击右上角 Aa 呼出苹果备忘录风格排版浮层，支持小标题、加粗、荧光高亮、圆点/数字列表与分隔线。\n悬停卡片可直接复制纯文本、置顶或删除。",
          contentHtml:
            "<h3>核心排版</h3><p>点击右上角 <strong>Aa</strong> 呼出苹果备忘录风格排版浮层，支持小标题、<strong>加粗</strong>、<mark>荧光高亮</mark>、圆点/数字列表与分隔线。</p><ul><li><p>行首敲 <code># </code> / <code>- </code> / <code>1. </code> 自动切换样式</p></li><li><p>悬停列表卡片可一键复制纯文本、置顶或删除</p></li></ul>",
          color: "#38BDF8",
          tags: ["入门", "记录"],
          pinned: true,
          createdAt: "2026-12-05 17:30:00",
          updatedAt: "2026-12-05 17:30:00",
        },
        {
          id: "note-mock-2",
          title: "周会灵感速记",
          content: "1. 梳理下周产品演示节奏\n2. 参考链接 https://github.com/masgilmoure-hub/BBnote",
          color: "#FBBF24",
          tags: ["工作"],
          pinned: false,
          createdAt: "2026-12-05 16:10:00",
          updatedAt: "2026-12-05 16:10:00",
        },
      ],
      categories: [
        { id: "cat-work", name: "工作", color: "#38BDF8" },
        { id: "cat-life", name: "生活", color: "#4ADE80" },
      ],
      countdowns: [
        {
          id: "cd-mock-1",
          title: "元旦假期",
          targetDate: "2027-01-01",
          mode: "countdown",
          repeat: "yearly",
          color: "#38BDF8",
          pinned: true,
        },
        {
          id: "cd-mock-2",
          title: "发薪日",
          targetDate: "2026-12-15",
          mode: "countdown",
          repeat: "monthly",
          color: "#FBBF24",
          pinned: false,
        },
      ],
      settings: {
        opacity: 0.66,
        fontSize: "md",
        blurEnabled: true,
        autostart: false,
        weatherMode: "auto",
        snowEffect: true,
      },
    },
    windowState: {
      todoCalendarVisible: true,
      notesVisible: true,
      weatherClockVisible: true,
      todoCalendarLocked: false,
      notesLocked: false,
      weatherClockLocked: false,
      todoCalendarAlwaysOnTop: false,
      notesAlwaysOnTop: false,
      weatherClockAlwaysOnTop: false,
      calendarExpanded: true,
      notesExpanded: false,
    },
    dataDir: "Local Preview",
    isCustomDataDir: false,
  };
}

export function useBbnoteStore(onOpenSettingsRequested?: () => void) {
  const [data, setData] = useState<BbnoteData | null>(null);
  const [windowState, setWindowState] = useState<WindowLocalState | null>(null);
  const [dataDir, setDataDir] = useState<string>("");
  const [isCustomDataDir, setIsCustomDataDir] = useState<boolean>(false);
  const [autostartEnabled, setAutostartEnabled] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState<number>(0);
  const dataRef = useRef<BbnoteData | null>(null);
  const settingsCbRef = useRef(onOpenSettingsRequested);
  const saveSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);
  const suppressBroadcastUntilRef = useRef(0);

  useEffect(() => {
    settingsCbRef.current = onOpenSettingsRequested;
  }, [onOpenSettingsRequested]);

  useEffect(() => {
    dataRef.current = data;
    if (data) {
      applyThemeTokens(data.settings.opacity, data.settings.fontSize);
    }
  }, [data]);

  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];

    async function fetchBootstrapWithRetry(): Promise<BootstrapPayload> {
      const delays = [150, 300, 500, 800, 1200, 1800];
      let lastErr: unknown;
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          return await fetchBootstrap();
        } catch (err) {
          lastErr = err;
          if (!active || attempt === delays.length) break;
          await new Promise((resolve) => window.setTimeout(resolve, delays[attempt]));
        }
      }
      throw lastErr;
    }

    async function init() {
      try {
        setLoading(true);
        setInitError(null);
        if (!isTauriEnv()) {
          const mock = createMockBootstrap();
          if (!active) return;
          setData(mock.data);
          setWindowState(mock.windowState);
          setDataDir(mock.dataDir);
          setIsCustomDataDir(mock.isCustomDataDir);
          setLoading(false);
          return;
        }

        const [boot, auto] = await Promise.all([
          fetchBootstrapWithRetry(),
          getAutostartStatus().catch(() => false),
        ]);
        if (!active) return;
        setData(boot.data);
        setWindowState(boot.windowState);
        setDataDir(boot.dataDir);
        setIsCustomDataDir(boot.isCustomDataDir);
        setAutostartEnabled(auto);
        setLoading(false);

        unlisteners.push(
          await subscribeDataUpdated((next) => {
            if (!active) return;
            // Ignore echo broadcasts triggered by our own rapid slider drags
            if (Date.now() < suppressBroadcastUntilRef.current) return;
            dataRef.current = next;
            setData(next);
          }),
          await subscribeWindowStateUpdated((ws) => {
            if (active) setWindowState(ws);
          }),
          await subscribeConfigUpdated((payload) => {
            if (!active) return;
            dataRef.current = payload.data;
            setData(payload.data);
            setWindowState(payload.windowState);
            setDataDir(payload.dataDir);
            setIsCustomDataDir(payload.isCustomDataDir);
          }),
          await subscribeOpenSettings(() => {
            settingsCbRef.current?.();
          })
        );
      } catch (err) {
        console.error("BBnote init failed:", err);
        if (active) {
          setInitError(err instanceof Error ? err.message : String(err || "初始化失败"));
          setLoading(false);
        }
      }
    }

    init();
    return () => {
      active = false;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      unlisteners.forEach((fn) => fn());
    };
  }, [reloadToken]);

  const retryInit = useCallback(() => {
    setReloadToken((n) => n + 1);
  }, []);

  const flushPersist = useCallback(async (payload: BbnoteData, seq: number) => {
    if (!isTauriEnv()) return;
    try {
      suppressBroadcastUntilRef.current = Date.now() + 260;
      const saved = await persistData(payload);
      // Only accept server response if no newer local edit superseded it
      if (seq === saveSeqRef.current) {
        dataRef.current = saved;
        setData(saved);
      }
    } catch (err) {
      console.error("Failed to save BBnote data:", err);
    }
  }, []);

  const flushPendingSave = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      if (dataRef.current) {
        void flushPersist(dataRef.current, saveSeqRef.current);
      }
    }
  }, [flushPersist]);

  useEffect(() => {
    const onUnload = () => flushPendingSave();
    window.addEventListener("beforeunload", onUnload);
    window.addEventListener("pagehide", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      window.removeEventListener("pagehide", onUnload);
    };
  }, [flushPendingSave]);

  const updateData = useCallback(
    (updater: (prev: BbnoteData) => BbnoteData, options?: { debounceMs?: number }) => {
      const prev = dataRef.current;
      if (!prev) return;
      const next = updater(prev);
      dataRef.current = next;
      setData(next);
      // Apply visual tokens immediately on the same frame for 144fps slider smoothness
      applyThemeTokens(next.settings.opacity, next.settings.fontSize);

      const seq = ++saveSeqRef.current;
      suppressBroadcastUntilRef.current = Date.now() + (options?.debounceMs ?? 0) + 260;

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const delay = options?.debounceMs ?? 0;
      if (delay > 0) {
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          if (dataRef.current) {
            void flushPersist(dataRef.current, seq);
          }
        }, delay);
      } else {
        void flushPersist(next, seq);
      }
    },
    [flushPersist]
  );

  const toggleLock = useCallback(async (label: string, locked: boolean) => {
    if (!isTauriEnv()) {
      setWindowState((prev) =>
        prev
          ? {
              ...prev,
              todoCalendarLocked: label === "todo-calendar" ? locked : prev.todoCalendarLocked,
              notesLocked: label === "notes" ? locked : prev.notesLocked,
              weatherClockLocked: label === "weather-clock" ? locked : prev.weatherClockLocked,
            }
          : prev
      );
      return;
    }
    const ws = await setWindowLocked(label, locked);
    setWindowState(ws);
  }, []);

  const toggleAlwaysOnTop = useCallback(async (label: string, alwaysOnTop: boolean) => {
    if (!isTauriEnv()) {
      setWindowState((prev) =>
        prev
          ? {
              ...prev,
              todoCalendarAlwaysOnTop:
                label === "todo-calendar" ? alwaysOnTop : prev.todoCalendarAlwaysOnTop,
              notesAlwaysOnTop: label === "notes" ? alwaysOnTop : prev.notesAlwaysOnTop,
              weatherClockAlwaysOnTop:
                label === "weather-clock" ? alwaysOnTop : prev.weatherClockAlwaysOnTop,
            }
          : prev
      );
      return;
    }
    const ws = await setWindowAlwaysOnTop(label, alwaysOnTop);
    setWindowState(ws);
  }, []);

  const toggleWindowVisible = useCallback(
    async (label: "todo-calendar" | "notes" | "weather-clock", visible: boolean) => {
      if (!isTauriEnv()) {
        setWindowState((prev) =>
          prev
            ? {
                ...prev,
                todoCalendarVisible:
                  label === "todo-calendar" ? visible : prev.todoCalendarVisible,
                notesVisible: label === "notes" ? visible : prev.notesVisible,
                weatherClockVisible:
                  label === "weather-clock" ? visible : prev.weatherClockVisible,
              }
            : prev
        );
        return;
      }
      const ws = await setWindowVisible(label, visible);
      setWindowState(ws);
    },
    []
  );

  const setCalendarExpanded = useCallback(async (expanded: boolean) => {
    if (!isTauriEnv()) {
      setWindowState((prev) => (prev ? { ...prev, calendarExpanded: expanded } : prev));
      return;
    }
    const ws = await toggleCalendarExpanded(expanded);
    setWindowState(ws);
  }, []);

  const setNotesExpanded = useCallback(async (expanded: boolean) => {
    if (!isTauriEnv()) {
      setWindowState((prev) => (prev ? { ...prev, notesExpanded: expanded } : prev));
      return;
    }
    const ws = await toggleNotesExpanded(expanded);
    setWindowState(ws);
  }, []);

  const updateDataDir = useCallback(async (newDir: string | null) => {
    const payload = await changeDataDir(newDir);
    setData(payload.data);
    setWindowState(payload.windowState);
    setDataDir(payload.dataDir);
    setIsCustomDataDir(payload.isCustomDataDir);
  }, []);

  const updateAutostart = useCallback(async (enabled: boolean) => {
    if (!isTauriEnv()) {
      setAutostartEnabled(enabled);
      return;
    }
    const actual = await setAutostart(enabled);
    setAutostartEnabled(actual);
  }, []);

  const exportBackup = useCallback(async (filePath: string) => {
    await exportBackupToPath(filePath);
  }, []);

  const importBackup = useCallback(async (filePath: string) => {
    const imported = await importBackupFromPath(filePath);
    setData(imported);
  }, []);

  const resetPositions = useCallback(async () => {
    if (!isTauriEnv()) return;
    const ws = await resetWindowPositions();
    setWindowState(ws);
  }, []);

  return {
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
    setNotesExpanded,
    updateDataDir,
    updateAutostart,
    exportBackup,
    importBackup,
    resetPositions,
  };
}
