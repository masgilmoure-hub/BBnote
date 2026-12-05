import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, SkipForward, X } from "lucide-react";
import {
  EVENT_COLORS,
  type RecurrenceFrequency,
  type RecurrenceRule,
  type TodoCategory,
  type TodoItem,
} from "../types/bbnote";
import { toDateKey } from "../utils/date";
import {
  getIsoWeekday,
  getRuleInterval,
  isSingleDayForcedRule,
} from "../utils/recurrence";
import { AutoGrowTitle } from "./AutoGrowTitle";
import { DatePickerField } from "./DatePickerField";
import { RepeatPickerField } from "./RepeatPickerField";

export interface EventDraft {
  id?: string;
  title: string;
  content: string;
  startDate: string;
  endDate: string;
  color: string;
  reminderAt: string;
  reminderTime: string;
  pinned: boolean;
  done: boolean;
  calendarOnly: boolean;
  categoryId: string;
  repeatFrequency: "none" | RecurrenceFrequency;
  repeatInterval: number;
  repeatWeekdays: number[];
  repeatUntil: string;
  excludedDates: string[];
  /** Set when opened by clicking a specific calendar occurrence of a recurring item */
  occurrenceDate?: string;
  occurrenceDone?: boolean;
}

interface EventDialogProps {
  open: boolean;
  draft: EventDraft | null;
  categories: TodoCategory[];
  onClose: () => void;
  onSave: (draft: EventDraft) => void;
  onDelete?: (id: string) => void;
  onClearSchedule?: (id: string) => void;
  onSkipOccurrence?: (id: string, occurrenceDate: string) => void;
  onToggleCompleteNow?: (id: string, occurrenceDate?: string) => void;
}

const EMPTY_DRAFT: EventDraft = {
  title: "",
  content: "",
  startDate: "",
  endDate: "",
  color: EVENT_COLORS[0].value,
  reminderAt: "",
  reminderTime: "",
  pinned: false,
  done: false,
  calendarOnly: false,
  categoryId: "",
  repeatFrequency: "none",
  repeatInterval: 1,
  repeatWeekdays: [],
  repeatUntil: "",
  excludedDates: [],
};

export function EventDialog({
  open,
  draft,
  categories,
  onClose,
  onSave,
  onDelete,
  onClearSchedule,
  onSkipOccurrence,
  onToggleCompleteNow,
}: EventDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [form, setForm] = useState<EventDraft>(EMPTY_DRAFT);

  useEffect(() => {
    if (draft) {
      setForm(draft);
    }
  }, [draft]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  const isRecurring = form.repeatFrequency !== "none";
  const safeInterval = Math.max(1, Math.min(99, Math.floor(form.repeatInterval || 1)));

  const previewRule: RecurrenceRule | null = useMemo(() => {
    if (form.repeatFrequency === "none") return null;
    return {
      frequency: form.repeatFrequency,
      interval: safeInterval > 1 ? safeInterval : undefined,
      weekdays: form.repeatFrequency === "weekly" ? form.repeatWeekdays : undefined,
      until: form.repeatUntil || undefined,
      reminderTime: form.reminderTime || undefined,
    };
  }, [
    form.repeatFrequency,
    safeInterval,
    form.repeatWeekdays,
    form.repeatUntil,
    form.reminderTime,
  ]);

  const singleDayLocked = isSingleDayForcedRule(previewRule);

  const handleCloseEvent = () => {
    const dialog = dialogRef.current;
    if (dialog) dialog.returnValue = "";
    onClose();
  };

  const commitSave = () => {
    const title = form.title.trim();
    if (!title) return;
    const endDate =
      !form.startDate
        ? ""
        : singleDayLocked || !form.endDate || form.endDate < form.startDate
          ? form.startDate
          : form.endDate;
    const safeUntil =
      form.repeatUntil && form.startDate && form.repeatUntil >= form.startDate
        ? form.repeatUntil
        : "";
    onSave({
      ...form,
      title,
      endDate,
      repeatInterval: safeInterval,
      repeatUntil: safeUntil,
    });
    dialogRef.current?.close();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    commitSave();
  };

  const isMarkedDoneNow = isRecurring ? Boolean(form.occurrenceDone) : form.done;
  const completeBtnLabel = isRecurring
    ? form.occurrenceDate
      ? isMarkedDoneNow
        ? `已完成 (${form.occurrenceDate.slice(5)}) · 取消`
        : `完成当天 (${form.occurrenceDate.slice(5)})`
      : "完成当前这一期"
    : isMarkedDoneNow
      ? "已完成 · 恢复未完成"
      : "标记完成";

  return (
    <dialog
      ref={dialogRef}
      className="bb-dialog"
      aria-labelledby={titleId}
      onClose={handleCloseEvent}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <form className="dialog-inner scroller" onSubmit={handleSubmit}>
        <div className="dialog-header">
          <h1 id={titleId} className="dialog-title">
            {form.id ? "编辑 Todo 排程与重复" : "新建 Todo / 日程"}
          </h1>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭弹窗"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={16} />
          </button>
        </div>

        {/* One-click immediate action bar when editing an existing item */}
        {form.id && onToggleCompleteNow && (
          <div className="dialog-quick-bar">
            <button
              type="button"
              className={`quick-complete-btn ${isMarkedDoneNow ? "is-done" : ""}`}
              onClick={() => {
                onToggleCompleteNow(form.id!, form.occurrenceDate);
                dialogRef.current?.close();
              }}
            >
              <Check size={14} strokeWidth={2.6} />
              <span>{completeBtnLabel}</span>
            </button>

            {isRecurring && form.occurrenceDate && onSkipOccurrence && (
              <button
                type="button"
                className="quick-skip-btn"
                title={`仅跳过 ${form.occurrenceDate} 这一天，其他周期照常`}
                onClick={() => {
                  onSkipOccurrence(form.id!, form.occurrenceDate!);
                  dialogRef.current?.close();
                }}
              >
                <SkipForward size={13} />
                <span>跳过当天</span>
              </button>
            )}
          </div>
        )}

        <div className="field-group">
          <label className="field-label" htmlFor="ev-title">
            标题
          </label>
          <AutoGrowTitle
            id="ev-title"
            className="field-input"
            value={form.title}
            placeholder="例如：上海出差 / 部门周例会"
            autoFocus
            required
            onChangeValue={(title) => setForm((f) => ({ ...f, title }))}
            onEnter={commitSave}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="ev-content">
            详细内容（可选）
          </label>
          <textarea
            id="ev-content"
            className="field-input field-textarea scroller"
            rows={2}
            value={form.content}
            placeholder="补充细节、会议链接或检查清单（Enter 保存，Shift+Enter 换行）…"
            onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                commitSave();
              }
            }}
          />
        </div>

        <div className="field-row">
          <div className="field-group">
            <label className="field-label" htmlFor="ev-start">
              开始日期（可选）
            </label>
            <DatePickerField
              id="ev-start"
              value={form.startDate}
              clearable
              placeholder="不排程"
              onChange={(startDate) => {
                setForm((f) => ({
                  ...f,
                  startDate,
                  endDate: !startDate
                    ? ""
                    : singleDayLocked || !f.endDate || f.endDate < startDate
                      ? startDate
                      : f.endDate,
                  repeatFrequency: !startDate ? "none" : f.repeatFrequency,
                  repeatInterval: !startDate ? 1 : f.repeatInterval,
                  repeatUntil:
                    !startDate || (f.repeatUntil && f.repeatUntil < startDate)
                      ? ""
                      : f.repeatUntil,
                  repeatWeekdays:
                    f.repeatFrequency === "weekly" &&
                    f.repeatWeekdays.length <= 1 &&
                    startDate
                      ? [getIsoWeekday(startDate)]
                      : f.repeatWeekdays,
                }));
              }}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="ev-end">
              结束日期（跨天）
            </label>
            <DatePickerField
              id="ev-end"
              value={singleDayLocked ? form.startDate : form.endDate}
              min={form.startDate || undefined}
              disabled={singleDayLocked || !form.startDate}
              placeholder="同开始日期"
              onChange={(endDate) => setForm((f) => ({ ...f, endDate }))}
            />
          </div>
        </div>

        {/* Compact Microsoft To Do style Repeat Popover + Category row */}
        <div className="field-row">
          <div className="field-group">
            <label className="field-label" htmlFor="ev-repeat">
              周期重复
            </label>
            <RepeatPickerField
              id="ev-repeat"
              startDate={form.startDate}
              disabled={!form.startDate}
              value={{
                frequency: form.repeatFrequency,
                interval: safeInterval,
                weekdays: form.repeatWeekdays,
                until: form.repeatUntil,
              }}
              onChange={(next) => {
                setForm((f) => {
                  const nextRule: RecurrenceRule | null =
                    next.frequency === "none"
                      ? null
                      : {
                          frequency: next.frequency,
                          interval: next.interval > 1 ? next.interval : undefined,
                          weekdays: next.weekdays,
                        };
                  const forceSingle = isSingleDayForcedRule(nextRule);
                  let nextReminderTime = f.reminderTime;
                  if (
                    next.frequency !== "none" &&
                    !nextReminderTime &&
                    f.reminderAt.includes("T")
                  ) {
                    nextReminderTime = f.reminderAt.slice(11, 16);
                  }
                  return {
                    ...f,
                    repeatFrequency: next.frequency,
                    repeatInterval: next.interval,
                    repeatWeekdays: next.weekdays,
                    repeatUntil: next.until,
                    endDate: forceSingle ? f.startDate : f.endDate,
                    reminderTime: nextReminderTime,
                  };
                });
              }}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="ev-category">
              所属分类
            </label>
            <select
              id="ev-category"
              className="field-input field-select"
              value={form.categoryId}
              onChange={(e) => setForm((f) => ({ ...f, categoryId: e.target.value }))}
            >
              <option value="">默认（无分类）</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isRecurring && form.excludedDates.length > 0 && (
          <div className="skipped-dates-strip">
            <span className="skipped-dates-label">已跳过：</span>
            {form.excludedDates.map((d) => (
              <span key={d} className="skipped-date-chip">
                <span>{d.slice(5)}</span>
                <button
                  type="button"
                  aria-label={`恢复已跳过的日期 ${d}`}
                  title={`点击恢复 ${d}`}
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      excludedDates: f.excludedDates.filter((x) => x !== d),
                    }))
                  }
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Reminder row (time-only when recurring, date+time when one-off) */}
        {isRecurring ? (
          <div className="field-group">
            <label className="field-label" htmlFor="ev-rem-time">
              <span>每次系统提醒时间（可选）</span>
              {form.reminderTime && (
                <button
                  type="button"
                  className="tab-btn"
                  style={{ fontSize: 11, color: "#7dd3fc" }}
                  onClick={() => setForm((f) => ({ ...f, reminderTime: "" }))}
                >
                  清除提醒
                </button>
              )}
            </label>
            <input
              id="ev-rem-time"
              className="field-input"
              type="time"
              value={form.reminderTime}
              onChange={(e) => setForm((f) => ({ ...f, reminderTime: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitSave();
                }
              }}
            />
          </div>
        ) : (
          <div className="field-group">
            <label className="field-label" htmlFor="ev-reminder-date">
              <span>Windows 系统提醒时间（可选）</span>
              {form.reminderAt && (
                <button
                  type="button"
                  className="tab-btn"
                  style={{ fontSize: 11, color: "#7dd3fc" }}
                  onClick={() => setForm((f) => ({ ...f, reminderAt: "" }))}
                >
                  清除提醒
                </button>
              )}
            </label>
            <div className="field-row">
              <DatePickerField
                id="ev-reminder-date"
                value={form.reminderAt ? form.reminderAt.slice(0, 10) : ""}
                clearable
                placeholder="提醒日期"
                onChange={(datePart) => {
                  setForm((f) => {
                    if (!datePart) return { ...f, reminderAt: "" };
                    const existingTime = f.reminderAt.includes("T")
                      ? f.reminderAt.slice(11, 16)
                      : "09:00";
                    return { ...f, reminderAt: `${datePart}T${existingTime || "09:00"}` };
                  });
                }}
              />
              <input
                id="ev-reminder-time"
                aria-label="提醒时间"
                className="field-input"
                type="time"
                value={form.reminderAt.includes("T") ? form.reminderAt.slice(11, 16) : ""}
                onChange={(e) => {
                  const timePart = e.target.value;
                  setForm((f) => {
                    if (!timePart) return { ...f, reminderAt: "" };
                    const datePart =
                      (f.reminderAt && f.reminderAt.slice(0, 10)) ||
                      f.startDate ||
                      toDateKey(new Date());
                    return { ...f, reminderAt: `${datePart}T${timePart}` };
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitSave();
                  }
                }}
              />
            </div>
          </div>
        )}

        <div className="field-group">
          <span className="field-label">日历色条颜色</span>
          <div className="color-swatches">
            {EVENT_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                title={c.name}
                aria-label={c.name}
                className={`color-swatch ${form.color === c.value ? "is-selected" : ""}`}
                style={{ backgroundColor: c.value }}
                onClick={() => setForm((f) => ({ ...f, color: c.value }))}
              />
            ))}
          </div>
        </div>

        <div className="field-group">
          <label className="toggle-row">
            <span>重要 / 标星置顶</span>
            <input
              type="checkbox"
              checked={form.pinned}
              onChange={(e) => setForm((f) => ({ ...f, pinned: e.target.checked }))}
            />
          </label>
          <label className="toggle-row">
            <span>同时显示在 Todo List</span>
            <input
              type="checkbox"
              checked={!form.calendarOnly}
              onChange={(e) =>
                setForm((f) => ({ ...f, calendarOnly: !e.target.checked }))
              }
            />
          </label>
        </div>

        <div className="dialog-footer">
          <div className="btn-row">
            {form.id && onDelete && (
              <button
                type="button"
                className="btn-danger"
                onClick={() => {
                  onDelete(form.id!);
                  dialogRef.current?.close();
                }}
              >
                {isRecurring ? "删除整条" : "删除"}
              </button>
            )}
            {form.id && form.startDate && !form.calendarOnly && !isRecurring && onClearSchedule && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  onClearSchedule(form.id!);
                  dialogRef.current?.close();
                }}
              >
                移出日历
              </button>
            )}
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => dialogRef.current?.close()}
            >
              取消
            </button>
            <button type="submit" className="btn-primary">
              保存
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}

export function todoToDraft(todo: TodoItem, occurrenceDate?: string): EventDraft {
  const rec = todo.recurrence;
  const fallbackWeekdays =
    rec?.frequency === "weekly"
      ? rec.weekdays && rec.weekdays.length > 0
        ? rec.weekdays
        : todo.startDate
          ? [getIsoWeekday(todo.startDate)]
          : [1]
      : [];
  const effectiveOccDate = rec ? occurrenceDate : undefined;
  return {
    id: todo.id,
    title: todo.title,
    content: todo.content || "",
    startDate: todo.startDate || "",
    endDate: todo.endDate || todo.startDate || "",
    color: todo.color || (todo.pinned ? "#F59E0B" : "#0EA5E9"),
    reminderAt: todo.reminderAt || "",
    reminderTime:
      rec?.reminderTime ||
      (rec && todo.reminderAt?.includes("T") ? todo.reminderAt.slice(11, 16) : ""),
    pinned: todo.pinned,
    done: todo.done,
    calendarOnly: todo.calendarOnly,
    categoryId: todo.categoryId || "",
    repeatFrequency: rec?.frequency ?? "none",
    repeatInterval: getRuleInterval(rec),
    repeatWeekdays: fallbackWeekdays,
    repeatUntil: rec?.until || "",
    excludedDates: rec ? [...(todo.excludedDates ?? [])] : [],
    occurrenceDate: effectiveOccDate,
    occurrenceDone: Boolean(
      effectiveOccDate && todo.completedDates?.includes(effectiveOccDate)
    ),
  };
}
