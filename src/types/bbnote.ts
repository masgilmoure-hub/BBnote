export interface TodoItem {
  id: string;
  title: string;
  done: boolean;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  startDate?: string; // "YYYY-MM-DD"
  endDate?: string;   // "YYYY-MM-DD"
  color?: string;
  reminderAt?: string; // "YYYY-MM-DDTHH:mm"
  reminderFired: boolean;
  calendarOnly: boolean;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type FontSizeOption = "sm" | "md" | "lg";

export interface AppSettings {
  opacity: number; // 0.0 - 0.95
  fontSize: FontSizeOption;
  blurEnabled: boolean;
  autostart: boolean;
}

export interface BbnoteData {
  version: number;
  updatedAt: string;
  todos: TodoItem[];
  notes: NoteItem[];
  settings: AppSettings;
}

export interface WindowGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowLocalState {
  todoCalendarVisible: boolean;
  notesVisible: boolean;
  todoCalendarLocked: boolean;
  notesLocked: boolean;
  todoCalendarAlwaysOnTop: boolean;
  notesAlwaysOnTop: boolean;
  calendarExpanded: boolean;
  todoCollapsedBounds?: WindowGeometry;
  todoExpandedBounds?: WindowGeometry;
  notesBounds?: WindowGeometry;
}

export interface BootstrapPayload {
  data: BbnoteData;
  windowState: WindowLocalState;
  dataDir: string;
  isCustomDataDir: boolean;
}

export const EVENT_COLORS = [
  { name: "暖橙", value: "#F59E0B" },
  { name: "琥珀", value: "#F97316" },
  { name: "天蓝", value: "#0EA5E9" },
  { name: "翠绿", value: "#22C55E" },
  { name: "紫罗兰", value: "#8B5CF6" },
  { name: "玫红", value: "#EC4899" },
] as const;
