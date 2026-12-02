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
  subscribeConfigUpdated,
  subscribeDataUpdated,
  subscribeOpenSettings,
  subscribeWindowStateUpdated,
  toggleCalendarExpanded,
} from "../api/bridge";
import type { BbnoteData, BootstrapPayload, FontSizeOption, WindowLocalState } from "../types/bbnote";

const FONT_SCALE_MAP: Record<FontSizeOption, string> = {
  sm: "12.5px",
  md: "13.5px",
  lg: "15px",
};

function applyThemeTokens(opacity: number, fontSize: FontSizeOption) {
  const root = document.documentElement;
  const clamped = Math.max(0, Math.min(0.95, opacity));
  root.style.setProperty("--bg-opacity", clamped.toFixed(2));
  root.style.setProperty("--border-opacity", Math.max(0.08, clamped * 0.22).toFixed(2));
  root.style.setProperty("--base-font-size", FONT_SCALE_MAP[fontSize] || "13.5px");
}

function createMockBootstrap(): BootstrapPayload {
  const now = new Date();
  const iso = now.toISOString();
  const today = iso.slice(0, 10);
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
          title: "小冰贴使用提示",
          content: "纯文本便签预览，支持标签筛选与搜索。",
          tags: ["入门", "记录"],
          pinned: false,
          createdAt: "2026-12-02 22:00:00",
          updatedAt: "2026-12-02 22:00:00",
        },
      ],
      settings: {
        opacity: 0.66,
        fontSize: "md",
        blurEnabled: true,
        autostart: false,
      },
    },
    windowState: {
      todoCalendarVisible: true,
      notesVisible: true,
      todoCalendarLocked: false,
      notesLocked: false,
      todoCalendarAlwaysOnTop: false,
      notesAlwaysOnTop: false,
      calendarExpanded: true,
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
  const dataRef = useRef<BbnoteData | null>(null);
  const settingsCbRef = useRef(onOpenSettingsRequested);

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

    async function init() {
      try {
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
          fetchBootstrap(),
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
            if (active) setData(next);
          }),
          await subscribeWindowStateUpdated((ws) => {
            if (active) setWindowState(ws);
          }),
          await subscribeConfigUpdated((payload) => {
            if (!active) return;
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
        if (active) setLoading(false);
      }
    }

    init();
    return () => {
      active = false;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  const updateData = useCallback(async (updater: (prev: BbnoteData) => BbnoteData) => {
    const prev = dataRef.current;
    if (!prev) return;
    const next = updater(prev);
    dataRef.current = next;
    setData(next);
    if (isTauriEnv()) {
      try {
        const saved = await persistData(next);
        dataRef.current = saved;
        setData(saved);
      } catch (err) {
        console.error("Failed to save BBnote data:", err);
      }
    }
  }, []);

  const toggleLock = useCallback(async (label: string, locked: boolean) => {
    if (!isTauriEnv()) {
      setWindowState((prev) =>
        prev
          ? {
              ...prev,
              todoCalendarLocked: label === "todo-calendar" ? locked : prev.todoCalendarLocked,
              notesLocked: label === "notes" ? locked : prev.notesLocked,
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
            }
          : prev
      );
      return;
    }
    const ws = await setWindowAlwaysOnTop(label, alwaysOnTop);
    setWindowState(ws);
  }, []);

  const setCalendarExpanded = useCallback(async (expanded: boolean) => {
    if (!isTauriEnv()) {
      setWindowState((prev) => (prev ? { ...prev, calendarExpanded: expanded } : prev));
      return;
    }
    const ws = await toggleCalendarExpanded(expanded);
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
    updateData,
    toggleLock,
    toggleAlwaysOnTop,
    setCalendarExpanded,
    updateDataDir,
    updateAutostart,
    exportBackup,
    importBackup,
    resetPositions,
  };
}
