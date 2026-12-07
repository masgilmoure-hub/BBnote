import { invoke } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { BbnoteData, BootstrapPayload, WindowLocalState } from "../types/bbnote";

export function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function getWindowRole(): "todo-calendar" | "notes" | "weather-clock" {
  const params = new URLSearchParams(window.location.search);
  const w = params.get("window");
  if (w === "notes") return "notes";
  if (w === "weather-clock") return "weather-clock";
  return "todo-calendar";
}

export async function fetchBootstrap(): Promise<BootstrapPayload> {
  return invoke<BootstrapPayload>("get_bootstrap");
}

export async function persistData(data: BbnoteData): Promise<BbnoteData> {
  return invoke<BbnoteData>("save_data", { data });
}

export async function setWindowLocked(label: string, locked: boolean): Promise<WindowLocalState> {
  return invoke<WindowLocalState>("set_window_locked", { label, locked });
}

export async function setWindowAlwaysOnTop(
  label: string,
  alwaysOnTop: boolean
): Promise<WindowLocalState> {
  return invoke<WindowLocalState>("set_window_always_on_top", { label, alwaysOnTop });
}

export async function setWindowVisible(
  label: string,
  visible: boolean
): Promise<WindowLocalState> {
  return invoke<WindowLocalState>("set_window_visible", { label, visible });
}

export async function toggleCalendarExpanded(expanded: boolean): Promise<WindowLocalState> {
  return invoke<WindowLocalState>("toggle_calendar_expanded", { expanded });
}

export async function toggleNotesExpanded(expanded: boolean): Promise<WindowLocalState> {
  return invoke<WindowLocalState>("toggle_notes_expanded", { expanded });
}

export async function changeDataDir(newDir: string | null): Promise<BootstrapPayload> {
  return invoke<BootstrapPayload>("set_data_dir", { newDir });
}

export async function exportBackupToPath(filePath: string): Promise<void> {
  return invoke<void>("export_backup", { filePath });
}

export async function importBackupFromPath(filePath: string): Promise<BbnoteData> {
  return invoke<BbnoteData>("import_backup", { filePath });
}

export async function setAutostart(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_autostart", { enabled });
}

export async function getAutostartStatus(): Promise<boolean> {
  return invoke<boolean>("get_autostart_status");
}

export async function resetWindowPositions(): Promise<WindowLocalState> {
  return invoke<WindowLocalState>("reset_window_positions");
}

export type WindowResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

export async function startWindowDragging(): Promise<void> {
  if (!isTauriEnv()) return;
  await getCurrentWindow().startDragging();
}

export async function startWindowResizing(direction: WindowResizeDirection): Promise<void> {
  if (!isTauriEnv()) return;
  await getCurrentWindow().startResizeDragging(direction);
}

export async function pickDataDirectory(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "选择小冰贴数据同步目录（如 OneDrive / 坚果云文件夹）",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickBackupExportPath(): Promise<string | null> {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const selected = await save({
    title: "导出小冰贴数据备份",
    defaultPath: `bbnote-backup-${dateStamp}.json`,
    filters: [{ name: "JSON 备份文件", extensions: ["json"] }],
  });
  return selected ?? null;
}

export async function pickBackupImportPath(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    title: "选择要恢复的小冰贴备份文件",
    filters: [{ name: "JSON 备份文件", extensions: ["json"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriEnv()) {
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function subscribeDataUpdated(
  cb: (data: BbnoteData) => void
): Promise<UnlistenFn> {
  return listen<BbnoteData>("bbnote://data-updated", (e) => cb(e.payload));
}

export async function subscribeWindowStateUpdated(
  cb: (ws: WindowLocalState) => void
): Promise<UnlistenFn> {
  return listen<WindowLocalState>("bbnote://window-state-updated", (e) => cb(e.payload));
}

export async function subscribeConfigUpdated(
  cb: (payload: BootstrapPayload) => void
): Promise<UnlistenFn> {
  return listen<BootstrapPayload>("bbnote://config-updated", (e) => cb(e.payload));
}

export async function subscribeOpenSettings(cb: () => void): Promise<UnlistenFn> {
  return getCurrentWindow().listen("bbnote://open-settings", () => cb());
}

export async function broadcastReplayTour(): Promise<void> {
  window.dispatchEvent(new Event("bbnote:replay-tour"));
  if (!isTauriEnv()) return;
  try {
    await emit("bbnote://replay-tour");
  } catch {
    // ignore if emit permission unavailable
  }
}

export async function subscribeReplayTour(cb: () => void): Promise<UnlistenFn> {
  const localHandler = () => cb();
  window.addEventListener("bbnote:replay-tour", localHandler);
  if (!isTauriEnv()) {
    return () => window.removeEventListener("bbnote:replay-tour", localHandler);
  }
  const unlisten = await listen("bbnote://replay-tour", () => cb());
  return () => {
    window.removeEventListener("bbnote:replay-tour", localHandler);
    unlisten();
  };
}
