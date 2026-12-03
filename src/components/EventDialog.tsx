import { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { EVENT_COLORS, type TodoItem } from "../types/bbnote";

export interface EventDraft {
  id?: string;
  title: string;
  startDate: string;
  endDate: string;
  color: string;
  reminderAt: string;
  pinned: boolean;
  done: boolean;
  calendarOnly: boolean;
}

interface EventDialogProps {
  open: boolean;
  draft: EventDraft | null;
  onClose: () => void;
  onSave: (draft: EventDraft) => void;
  onDelete?: (id: string) => void;
  onClearSchedule?: (id: string) => void;
}

export function EventDialog({
  open,
  draft,
  onClose,
  onSave,
  onDelete,
  onClearSchedule,
}: EventDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [form, setForm] = useState<EventDraft>({
    title: "",
    startDate: "",
    endDate: "",
    color: EVENT_COLORS[0].value,
    reminderAt: "",
    pinned: false,
    done: false,
    calendarOnly: false,
  });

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

  const handleCloseEvent = () => {
    const dialog = dialogRef.current;
    if (dialog) dialog.returnValue = "";
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    if (!title) return;
    const endDate =
      form.startDate && form.endDate && form.endDate >= form.startDate
        ? form.endDate
        : form.startDate;
    onSave({ ...form, title, endDate });
    dialogRef.current?.close();
  };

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
            {form.id ? "编辑排程与提醒" : "新建日历日程"}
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

        <div className="field-group">
          <label className="field-label" htmlFor="ev-title">
            标题
          </label>
          <input
            id="ev-title"
            className="field-input"
            type="text"
            value={form.title}
            placeholder="例如：上海出差 / 部门月度例会"
            autoFocus
            required
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          />
        </div>

        <div className="field-row">
          <div className="field-group">
            <label className="field-label" htmlFor="ev-start">
              开始日期
            </label>
            <input
              id="ev-start"
              className="field-input"
              type="date"
              value={form.startDate}
              onChange={(e) => {
                const startDate = e.target.value;
                setForm((f) => ({
                  ...f,
                  startDate,
                  endDate: !startDate
                    ? ""
                    : !f.endDate || f.endDate < startDate
                      ? startDate
                      : f.endDate,
                }));
              }}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="ev-end">
              结束日期（跨天）
            </label>
            <input
              id="ev-end"
              className="field-input"
              type="date"
              value={form.endDate}
              min={form.startDate || undefined}
              onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))}
            />
          </div>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="ev-reminder">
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
          <input
            id="ev-reminder"
            className="field-input"
            type="datetime-local"
            value={form.reminderAt}
            onChange={(e) => setForm((f) => ({ ...f, reminderAt: e.target.value }))}
          />
        </div>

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
            <span>置顶重点（暖黄圆点）</span>
            <input
              type="checkbox"
              checked={form.pinned}
              onChange={(e) => setForm((f) => ({ ...f, pinned: e.target.checked }))}
            />
          </label>
          <label className="toggle-row">
            <span>同时显示在待办清单</span>
            <input
              type="checkbox"
              checked={!form.calendarOnly}
              onChange={(e) =>
                setForm((f) => ({ ...f, calendarOnly: !e.target.checked }))
              }
            />
          </label>
          {form.id && (
            <label className="toggle-row">
              <span>已归档完成</span>
              <input
                type="checkbox"
                checked={form.done}
                onChange={(e) => setForm((f) => ({ ...f, done: e.target.checked }))}
              />
            </label>
          )}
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
                删除
              </button>
            )}
            {form.id && form.startDate && !form.calendarOnly && onClearSchedule && (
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

export function todoToDraft(todo: TodoItem): EventDraft {
  return {
    id: todo.id,
    title: todo.title,
    startDate: todo.startDate || "",
    endDate: todo.endDate || todo.startDate || "",
    color: todo.color || (todo.pinned ? "#F59E0B" : "#0EA5E9"),
    reminderAt: todo.reminderAt || "",
    pinned: todo.pinned,
    done: todo.done,
    calendarOnly: todo.calendarOnly,
  };
}
