export interface TodoCategory {
  id: string;
  name: string;
  color?: string;
}

export type RecurrenceFrequency =
  | "daily"
  | "workdays"
  | "weekly"
  | "monthly"
  | "yearly"
  | "lunar_yearly";

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  interval?: number; // >= 1, default 1 (e.g. 2 for biweekly / every 2 months)
  weekdays?: number[]; // 1=Mon .. 7=Sun (for "weekly")
  until?: string; // "YYYY-MM-DD"
  reminderTime?: string; // "HH:mm"
}

export interface TodoItem {
  id: string;
  title: string;
  content?: string;
  done: boolean;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  startDate?: string; // "YYYY-MM-DD"
  endDate?: string; // "YYYY-MM-DD"
  color?: string;
  reminderAt?: string; // "YYYY-MM-DDTHH:mm"
  reminderFired: boolean;
  calendarOnly: boolean;
  recurrence?: RecurrenceRule;
  completedDates?: string[];
  excludedDates?: string[];
  categoryId?: string;
  sortOrder?: number;
}

export type CountdownMode = "countdown" | "countup";
export type CountdownRepeat = "none" | "monthly" | "yearly" | "lunar_yearly";

export interface CountdownItem {
  id: string;
  title: string;
  targetDate: string; // "YYYY-MM-DD"
  mode: CountdownMode;
  repeat: CountdownRepeat;
  color?: string;
  pinned?: boolean;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  contentHtml?: string;
  color?: string;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export const NOTE_COLORS = [
  { label: "冰蓝", value: "#38BDF8" },
  { label: "琥珀", value: "#FBBF24" },
  { label: "薄荷", value: "#4ADE80" },
  { label: "珊瑚", value: "#FB7185" },
  { label: "淡紫", value: "#A78BFA" },
] as const;

export type FontSizeOption = "sm" | "md" | "lg";

export type WeatherMode = "auto" | "manual";

export interface WeatherLocation {
  name: string;
  admin?: string;
  latitude: number;
  longitude: number;
}

export interface AppSettings {
  opacity: number; // 0.0 - 0.95
  fontSize: FontSizeOption;
  blurEnabled: boolean;
  autostart: boolean;
  weatherMode?: WeatherMode;
  weatherLocation?: WeatherLocation;
  snowEffect?: boolean;
}

export interface BbnoteData {
  version: number;
  updatedAt: string;
  todos: TodoItem[];
  notes: NoteItem[];
  categories?: TodoCategory[];
  countdowns?: CountdownItem[];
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
  weatherClockVisible: boolean;
  todoCalendarLocked: boolean;
  notesLocked: boolean;
  weatherClockLocked: boolean;
  todoCalendarAlwaysOnTop: boolean;
  notesAlwaysOnTop: boolean;
  weatherClockAlwaysOnTop: boolean;
  calendarExpanded: boolean;
  notesExpanded?: boolean;
  todoCollapsedBounds?: WindowGeometry;
  todoExpandedBounds?: WindowGeometry;
  notesBounds?: WindowGeometry;
  notesExpandedBounds?: WindowGeometry;
  weatherClockBounds?: WindowGeometry;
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
