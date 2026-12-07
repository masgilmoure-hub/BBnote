mod desktop;
mod models;
mod storage;

use crate::models::{BbnoteData, BootstrapPayload, RecurrenceRule, TodoItem, WindowGeometry, WindowLocalState};
use crate::storage::StorageManager;
use chrono::{Datelike, NaiveDate, NaiveDateTime};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

pub const WIN_TODO: &str = "todo-calendar";
pub const WIN_NOTES: &str = "notes";
pub const WIN_WEATHER: &str = "weather-clock";

struct TrayHandles {
    show_todo: CheckMenuItem<tauri::Wry>,
    show_notes: CheckMenuItem<tauri::Wry>,
    show_weather: CheckMenuItem<tauri::Wry>,
    lock_all: CheckMenuItem<tauri::Wry>,
}

struct AppState {
    storage: Arc<StorageManager>,
    tray: Mutex<Option<TrayHandles>>,
    suppress_geom: AtomicBool,
}

impl AppState {
    fn sync_tray_checks(&self, ws: &WindowLocalState) {
        if let Ok(guard) = self.tray.lock() {
            if let Some(handles) = guard.as_ref() {
                let _ = handles.show_todo.set_checked(ws.todo_calendar_visible);
                let _ = handles.show_notes.set_checked(ws.notes_visible);
                let _ = handles.show_weather.set_checked(ws.weather_clock_visible);
                let all_locked =
                    ws.todo_calendar_locked && ws.notes_locked && ws.weather_clock_locked;
                let _ = handles.lock_all.set_checked(all_locked);
            }
        }
    }
}

fn logical_work_area(window: &WebviewWindow) -> (i32, i32, i32, i32) {
    if let Ok(Some(monitor)) = window.current_monitor().or_else(|_| window.primary_monitor()) {
        let sf = monitor.scale_factor();
        let wa = monitor.work_area();
        return (
            (wa.position.x as f64 / sf).round() as i32,
            (wa.position.y as f64 / sf).round() as i32,
            (wa.size.width as f64 / sf).round() as i32,
            (wa.size.height as f64 / sf).round() as i32,
        );
    }
    (0, 0, 1440, 860)
}

fn compute_default_geometries(
    window: &WebviewWindow,
) -> (WindowGeometry, WindowGeometry, WindowGeometry, WindowGeometry) {
    let (wx, wy, ww, wh) = logical_work_area(window);
    let margin = 20;

    let notes_w = 330u32.min((ww - margin * 2).max(280) as u32);
    let notes_h = 370u32.min(((wh - margin * 3) as f64 * 0.44).round().max(280.0) as u32);
    let notes_geom = WindowGeometry {
        x: wx + ww - notes_w as i32 - margin,
        y: wy + margin,
        width: notes_w,
        height: notes_h,
    };

    let weather_w = 324u32.min((ww - margin * 2).max(256) as u32);
    let weather_h = 156u32;
    let weather_geom = WindowGeometry {
        x: (notes_geom.x - weather_w as i32 - 12).max(wx + margin),
        y: wy + margin,
        width: weather_w,
        height: weather_h,
    };

    let todo_h = 460u32.min((wh - notes_h as i32 - margin * 3).max(320) as u32);
    let todo_exp_w = 840u32.min((ww - margin * 2).max(560) as u32);
    let todo_col_w = 340u32.min((ww - margin * 2).max(280) as u32);

    let todo_expanded = WindowGeometry {
        x: wx + ww - todo_exp_w as i32 - margin,
        y: wy + wh - todo_h as i32 - margin,
        width: todo_exp_w,
        height: todo_h,
    };

    let todo_collapsed = WindowGeometry {
        x: wx + ww - todo_col_w as i32 - margin,
        y: wy + wh - todo_h as i32 - margin,
        width: todo_col_w,
        height: todo_h,
    };

    (todo_expanded, todo_collapsed, notes_geom, weather_geom)
}

fn clamp_geometry_to_work_area(geom: &WindowGeometry, work: (i32, i32, i32, i32)) -> WindowGeometry {
    let (wx, wy, ww, wh) = work;
    let w = geom.width.min((ww - 16).max(250) as u32).max(250);
    let h = geom.height.min((wh - 16).max(120) as u32).max(120);
    let max_x = wx + ww - w as i32 - 4;
    let max_y = wy + wh - h as i32 - 4;
    let x = geom.x.clamp(wx + 4, max_x.max(wx + 4));
    let y = geom.y.clamp(wy + 4, max_y.max(wy + 4));
    WindowGeometry { x, y, width: w, height: h }
}

fn read_logical_geometry(window: &WebviewWindow) -> Option<WindowGeometry> {
    let sf = window.scale_factor().ok()?;
    let pos = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    Some(WindowGeometry {
        x: (pos.x as f64 / sf).round() as i32,
        y: (pos.y as f64 / sf).round() as i32,
        width: (size.width as f64 / sf).round().max(250.0) as u32,
        height: (size.height as f64 / sf).round().max(120.0) as u32,
    })
}

fn apply_geometry(window: &WebviewWindow, geom: &WindowGeometry) {
    let _ = window.set_size(LogicalSize::new(geom.width as f64, geom.height as f64));
    let _ = window.set_position(LogicalPosition::new(geom.x as f64, geom.y as f64));
}

fn apply_blur_all(app: &AppHandle, enabled: bool, opacity: f64) {
    for label in [WIN_TODO, WIN_NOTES, WIN_WEATHER] {
        if let Some(win) = app.get_webview_window(label) {
            desktop::apply_window_blur(&win, enabled, opacity);
        }
    }
}

fn build_bootstrap(state: &AppState) -> BootstrapPayload {
    BootstrapPayload {
        data: state.storage.get_data(),
        window_state: state.storage.get_window_state(),
        data_dir: state.storage.active_data_dir().to_string_lossy().to_string(),
        is_custom_data_dir: state.storage.is_custom_data_dir(),
    }
}

#[tauri::command]
fn get_bootstrap(state: State<'_, AppState>) -> BootstrapPayload {
    build_bootstrap(&state)
}

#[tauri::command]
fn save_data(
    app: AppHandle,
    state: State<'_, AppState>,
    data: BbnoteData,
) -> Result<BbnoteData, String> {
    let saved = state.storage.save_data(data)?;
    desktop::set_snow_roof_active(saved.settings.snow_effect);
    let _ = app.emit("bbnote://data-updated", saved.clone());
    Ok(saved)
}

#[tauri::command]
fn set_window_locked(
    app: AppHandle,
    state: State<'_, AppState>,
    label: String,
    locked: bool,
) -> Result<WindowLocalState, String> {
    let updated = state.storage.update_window_state(|ws| {
        if label == WIN_TODO {
            ws.todo_calendar_locked = locked;
        } else if label == WIN_NOTES {
            ws.notes_locked = locked;
        } else if label == WIN_WEATHER {
            ws.weather_clock_locked = locked;
        }
    })?;
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.set_resizable(!locked);
    }
    state.sync_tray_checks(&updated);
    let _ = app.emit("bbnote://window-state-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn set_window_always_on_top(
    app: AppHandle,
    state: State<'_, AppState>,
    label: String,
    always_on_top: bool,
) -> Result<WindowLocalState, String> {
    let updated = state.storage.update_window_state(|ws| {
        if label == WIN_TODO {
            ws.todo_calendar_always_on_top = always_on_top;
        } else if label == WIN_NOTES {
            ws.notes_always_on_top = always_on_top;
        } else if label == WIN_WEATHER {
            ws.weather_clock_always_on_top = always_on_top;
        }
    })?;
    if let Some(win) = app.get_webview_window(&label) {
        desktop::configure_desktop_window(&win, always_on_top);
    }
    let _ = app.emit("bbnote://window-state-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn set_window_visible(
    app: AppHandle,
    state: State<'_, AppState>,
    label: String,
    visible: bool,
) -> Result<WindowLocalState, String> {
    apply_window_visibility(&app, &state, &label, visible)
}

#[tauri::command]
fn toggle_calendar_expanded(
    app: AppHandle,
    state: State<'_, AppState>,
    expanded: bool,
) -> Result<WindowLocalState, String> {
    let Some(win) = app.get_webview_window(WIN_TODO) else {
        return Err("找不到待办与日历窗口".to_string());
    };

    let current_ws = state.storage.get_window_state();
    if current_ws.calendar_expanded == expanded {
        return Ok(current_ws);
    }

    let work = logical_work_area(&win);
    let (wx, _wy, ww, _wh) = work;
    let cur_geom = read_logical_geometry(&win);
    let (def_exp, def_col, _, _) = compute_default_geometries(&win);

    // Save current bounds before switching
    let target_geom = if let Some(cur) = &cur_geom {
        let target_w = if expanded {
            current_ws
                .todo_expanded_bounds
                .as_ref()
                .map(|b| b.width)
                .unwrap_or(def_exp.width)
        } else {
            current_ws
                .todo_collapsed_bounds
                .as_ref()
                .map(|b| b.width)
                .unwrap_or(def_col.width)
        };
        let target_h = cur.height;

        // Keep right edge anchored when widget lives on the right half of the monitor
        let center_x = cur.x + (cur.width as i32) / 2;
        let on_right_half = center_x >= wx + ww / 2;
        let desired_x = if on_right_half {
            (cur.x + cur.width as i32) - target_w as i32
        } else {
            cur.x
        };

        clamp_geometry_to_work_area(
            &WindowGeometry {
                x: desired_x,
                y: cur.y,
                width: target_w,
                height: target_h,
            },
            work,
        )
    } else if expanded {
        def_exp
    } else {
        def_col
    };

    state.suppress_geom.store(true, Ordering::SeqCst);
    let _ = win.set_min_size(Some(LogicalSize::new(
        if expanded { 620.0 } else { 280.0 },
        300.0,
    )));
    apply_geometry(&win, &target_geom);
    state.suppress_geom.store(false, Ordering::SeqCst);

    let updated = state.storage.update_window_state(|ws| {
        if let Some(cur) = cur_geom {
            if ws.calendar_expanded {
                ws.todo_expanded_bounds = Some(cur);
            } else {
                ws.todo_collapsed_bounds = Some(cur);
            }
        }
        ws.calendar_expanded = expanded;
        if expanded {
            ws.todo_expanded_bounds = Some(target_geom.clone());
        } else {
            ws.todo_collapsed_bounds = Some(target_geom.clone());
        }
    })?;

    // Re-apply desktop z-order cleanly after resize
    desktop::configure_desktop_window(&win, updated.todo_calendar_always_on_top);
    let _ = app.emit("bbnote://window-state-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn toggle_notes_expanded(
    app: AppHandle,
    state: State<'_, AppState>,
    expanded: bool,
) -> Result<WindowLocalState, String> {
    let Some(win) = app.get_webview_window(WIN_NOTES) else {
        return Err("找不到便签窗口".to_string());
    };

    let current_ws = state.storage.get_window_state();
    if current_ws.notes_expanded == expanded {
        return Ok(current_ws);
    }

    let work = logical_work_area(&win);
    let (wx, _wy, ww, _wh) = work;
    let cur_geom = read_logical_geometry(&win);
    let (_, _, def_notes, _) = compute_default_geometries(&win);
    let def_exp_w = 660u32.min((ww - 40).max(520) as u32);
    let def_exp_geom = WindowGeometry {
        x: wx + ww - def_exp_w as i32 - 20,
        y: def_notes.y,
        width: def_exp_w,
        height: def_notes.height.max(420),
    };

    let target_geom = if let Some(cur) = &cur_geom {
        let target_w = if expanded {
            current_ws
                .notes_expanded_bounds
                .as_ref()
                .map(|b| b.width)
                .unwrap_or(def_exp_w)
        } else {
            current_ws
                .notes_bounds
                .as_ref()
                .map(|b| b.width)
                .unwrap_or(def_notes.width)
        };
        let target_h = if expanded {
            cur.height.max(360)
        } else {
            cur.height
        };

        let center_x = cur.x + (cur.width as i32) / 2;
        let on_right_half = center_x >= wx + ww / 2;
        let desired_x = if on_right_half {
            (cur.x + cur.width as i32) - target_w as i32
        } else {
            cur.x
        };

        clamp_geometry_to_work_area(
            &WindowGeometry {
                x: desired_x,
                y: cur.y,
                width: target_w,
                height: target_h,
            },
            work,
        )
    } else if expanded {
        def_exp_geom
    } else {
        def_notes
    };

    state.suppress_geom.store(true, Ordering::SeqCst);
    let _ = win.set_min_size(Some(LogicalSize::new(
        if expanded { 520.0 } else { 260.0 },
        280.0,
    )));
    apply_geometry(&win, &target_geom);
    state.suppress_geom.store(false, Ordering::SeqCst);

    let updated = state.storage.update_window_state(|ws| {
        if let Some(cur) = cur_geom {
            if ws.notes_expanded {
                ws.notes_expanded_bounds = Some(cur);
            } else {
                ws.notes_bounds = Some(cur);
            }
        }
        ws.notes_expanded = expanded;
        if expanded {
            ws.notes_expanded_bounds = Some(target_geom.clone());
        } else {
            ws.notes_bounds = Some(target_geom.clone());
        }
    })?;

    desktop::configure_desktop_window(&win, updated.notes_always_on_top);
    let _ = app.emit("bbnote://window-state-updated", updated.clone());
    Ok(updated)
}

#[tauri::command]
fn set_data_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    new_dir: Option<String>,
) -> Result<BootstrapPayload, String> {
    let data = state.storage.change_data_dir(&app, new_dir)?;
    desktop::set_snow_roof_active(data.settings.snow_effect);
    apply_blur_all(&app, data.settings.blur_enabled, data.settings.opacity);
    let payload = build_bootstrap(&state);
    let _ = app.emit("bbnote://data-updated", data);
    let _ = app.emit("bbnote://config-updated", payload.clone());
    Ok(payload)
}

#[tauri::command]
fn export_backup(state: State<'_, AppState>, file_path: String) -> Result<(), String> {
    state.storage.export_backup(&file_path)
}

#[tauri::command]
fn import_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
) -> Result<BbnoteData, String> {
    let imported = state.storage.import_backup(&file_path)?;
    desktop::set_snow_roof_active(imported.settings.snow_effect);
    apply_blur_all(&app, imported.settings.blur_enabled, imported.settings.opacity);
    let _ = app.emit("bbnote://data-updated", imported.clone());
    Ok(imported)
}

#[tauri::command]
fn set_autostart(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<bool, String> {
    let autolaunch = app.autolaunch();
    if enabled {
        autolaunch
            .enable()
            .map_err(|e| format!("开启开机自启失败: {e}"))?;
    } else {
        autolaunch
            .disable()
            .map_err(|e| format!("关闭开机自启失败: {e}"))?;
    }
    let actual = autolaunch.is_enabled().unwrap_or(enabled);
    let mut data = state.storage.get_data();
    data.settings.autostart = actual;
    let saved = state.storage.save_data(data)?;
    let _ = app.emit("bbnote://data-updated", saved);
    Ok(actual)
}

#[tauri::command]
fn get_autostart_status(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn reset_window_positions(app: AppHandle, state: State<'_, AppState>) -> Result<WindowLocalState, String> {
    apply_default_positions(&app, &state)
}

fn apply_default_positions(app: &AppHandle, state: &AppState) -> Result<WindowLocalState, String> {
    let Some(todo_win) = app.get_webview_window(WIN_TODO) else {
        return Err("找不到待办窗口".to_string());
    };
    let (def_exp, def_col, def_notes, def_weather) = compute_default_geometries(&todo_win);
    let current = state.storage.get_window_state();

    state.suppress_geom.store(true, Ordering::SeqCst);
    let todo_target = if current.calendar_expanded { &def_exp } else { &def_col };
    apply_geometry(&todo_win, todo_target);
    if let Some(notes_win) = app.get_webview_window(WIN_NOTES) {
        let work = logical_work_area(&notes_win);
        let (wx, _wy, ww, _wh) = work;
        let def_exp_w = 660u32.min((ww - 40).max(520) as u32);
        let def_notes_exp = WindowGeometry {
            x: wx + ww - def_exp_w as i32 - 20,
            y: def_notes.y,
            width: def_exp_w,
            height: def_notes.height.max(420),
        };
        let notes_target = if current.notes_expanded {
            &def_notes_exp
        } else {
            &def_notes
        };
        let _ = notes_win.set_min_size(Some(LogicalSize::new(
            if current.notes_expanded { 520.0 } else { 260.0 },
            280.0,
        )));
        apply_geometry(&notes_win, notes_target);
    }
    if let Some(weather_win) = app.get_webview_window(WIN_WEATHER) {
        apply_geometry(&weather_win, &def_weather);
    }
    state.suppress_geom.store(false, Ordering::SeqCst);

    let updated = state.storage.update_window_state(|ws| {
        ws.todo_expanded_bounds = Some(def_exp);
        ws.todo_collapsed_bounds = Some(def_col);
        ws.notes_bounds = Some(def_notes);
        ws.notes_expanded_bounds = None;
        ws.weather_clock_bounds = Some(def_weather);
    })?;
    let _ = app.emit("bbnote://window-state-updated", updated.clone());
    Ok(updated)
}

fn resolve_reveal_targets(ws: &WindowLocalState) -> (bool, bool, bool, bool) {
    if ws.todo_calendar_visible || ws.notes_visible || ws.weather_clock_visible {
        (
            ws.todo_calendar_visible,
            ws.notes_visible,
            ws.weather_clock_visible,
            false,
        )
    } else {
        // Fallback: if all windows were hidden, bring back the main Todo/Calendar window
        (true, false, false, true)
    }
}

fn apply_window_visibility(
    app: &AppHandle,
    state: &AppState,
    label: &str,
    visible: bool,
) -> Result<WindowLocalState, String> {
    if label != WIN_TODO && label != WIN_NOTES && label != WIN_WEATHER {
        return Err(format!("未知窗口标识: {label}"));
    }

    let updated = state.storage.update_window_state(|ws| {
        if label == WIN_TODO {
            ws.todo_calendar_visible = visible;
        } else if label == WIN_NOTES {
            ws.notes_visible = visible;
        } else if label == WIN_WEATHER {
            ws.weather_clock_visible = visible;
        }
    })?;

    if let Some(win) = app.get_webview_window(label) {
        if visible {
            let work = logical_work_area(&win);
            let (def_exp, def_col, def_notes, def_weather) = compute_default_geometries(&win);
            let stored = if label == WIN_TODO {
                if updated.calendar_expanded {
                    updated.todo_expanded_bounds.as_ref()
                } else {
                    updated.todo_collapsed_bounds.as_ref()
                }
            } else if label == WIN_NOTES {
                updated.notes_bounds.as_ref()
            } else {
                updated.weather_clock_bounds.as_ref()
            };
            let desired = match stored {
                Some(g) => clamp_geometry_to_work_area(g, work),
                None => {
                    if label == WIN_TODO {
                        if updated.calendar_expanded {
                            def_exp
                        } else {
                            def_col
                        }
                    } else if label == WIN_NOTES {
                        def_notes
                    } else {
                        def_weather
                    }
                }
            };
            if stored.map(|g| *g != desired).unwrap_or(true) {
                state.suppress_geom.store(true, Ordering::SeqCst);
                apply_geometry(&win, &desired);
                state.suppress_geom.store(false, Ordering::SeqCst);
            }

            let _ = win.unminimize();
            let _ = win.show();
            let aot = if label == WIN_TODO {
                updated.todo_calendar_always_on_top
            } else if label == WIN_NOTES {
                updated.notes_always_on_top
            } else {
                updated.weather_clock_always_on_top
            };
            desktop::configure_desktop_window(&win, aot);
            desktop::reveal_desktop_window(&win, aot);
        } else {
            let _ = win.hide();
        }
    }

    state.sync_tray_checks(&updated);
    let _ = app.emit("bbnote://window-state-updated", updated.clone());
    Ok(updated)
}

fn reveal_existing_windows(app: &AppHandle) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let ws = state.storage.get_window_state();
    let (reveal_todo, reveal_notes, reveal_weather, fallback_open_todo) =
        resolve_reveal_targets(&ws);
    if fallback_open_todo {
        let _ = apply_window_visibility(app, &state, WIN_TODO, true);
        return;
    }

    if reveal_todo {
        if let Some(w) = app.get_webview_window(WIN_TODO) {
            let _ = w.unminimize();
            let _ = w.show();
            desktop::configure_desktop_window(&w, ws.todo_calendar_always_on_top);
            desktop::reveal_desktop_window(&w, ws.todo_calendar_always_on_top);
        }
    }
    if reveal_notes {
        if let Some(w) = app.get_webview_window(WIN_NOTES) {
            let _ = w.unminimize();
            let _ = w.show();
            desktop::configure_desktop_window(&w, ws.notes_always_on_top);
            desktop::reveal_desktop_window(&w, ws.notes_always_on_top);
        }
    }
    if reveal_weather {
        if let Some(w) = app.get_webview_window(WIN_WEATHER) {
            let _ = w.unminimize();
            let _ = w.show();
            desktop::configure_desktop_window(&w, ws.weather_clock_always_on_top);
            desktop::reveal_desktop_window(&w, ws.weather_clock_always_on_top);
        }
    }
}

fn toggle_window_visibility(app: &AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let ws = state.storage.get_window_state();
    let currently_visible = if label == WIN_TODO {
        ws.todo_calendar_visible
    } else if label == WIN_NOTES {
        ws.notes_visible
    } else if label == WIN_WEATHER {
        ws.weather_clock_visible
    } else {
        return;
    };
    let _ = apply_window_visibility(app, &state, label, !currently_visible);
}

fn toggle_lock_all(app: &AppHandle) {
    let state = app.state::<AppState>();
    let current = state.storage.get_window_state();
    let target_locked =
        !(current.todo_calendar_locked && current.notes_locked && current.weather_clock_locked);
    if let Ok(ws) = state.storage.update_window_state(|ws| {
        ws.todo_calendar_locked = target_locked;
        ws.notes_locked = target_locked;
        ws.weather_clock_locked = target_locked;
    }) {
        for label in [WIN_TODO, WIN_NOTES, WIN_WEATHER] {
            if let Some(win) = app.get_webview_window(label) {
                let _ = win.set_resizable(!target_locked);
            }
        }
        state.sync_tray_checks(&ws);
        let _ = app.emit("bbnote://window-state-updated", ws);
    }
}

fn parse_reminder_datetime(raw: &str) -> Option<NaiveDateTime> {
    let trimmed = raw.trim();
    NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M")
        .or_else(|_| NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%dT%H:%M:%S"))
        .ok()
}

fn parse_date_key(raw: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(raw.trim(), "%Y-%m-%d").ok()
}

fn days_in_month(year: i32, month: u32) -> u32 {
    let (next_y, next_m) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    NaiveDate::from_ymd_opt(next_y, next_m, 1)
        .and_then(|d| d.pred_opt())
        .map(|d| d.day())
        .unwrap_or(28)
}

fn start_of_iso_week(date: NaiveDate) -> NaiveDate {
    let offset = date.weekday().num_days_from_monday() as u64;
    date.checked_sub_days(chrono::Days::new(offset)).unwrap_or(date)
}

/// Returns `Some(true/false)` for solar recurrence rules handled natively in Rust,
/// or `None` for rules requiring Chinese holiday / lunar tables (`workdays`, `lunar_yearly`).
fn matches_solar_recurrence(
    rule: &RecurrenceRule,
    anchor: NaiveDate,
    candidate: NaiveDate,
) -> Option<bool> {
    if candidate < anchor {
        return Some(false);
    }
    let interval = rule.interval.unwrap_or(1).max(1) as i64;
    match rule.frequency.as_str() {
        "daily" => {
            let days_diff = (candidate - anchor).num_days();
            Some(days_diff >= 0 && days_diff % interval == 0)
        }
        "weekly" => {
            let anchor_mon = start_of_iso_week(anchor);
            let cand_mon = start_of_iso_week(candidate);
            let weeks_diff = (cand_mon - anchor_mon).num_days() / 7;
            if weeks_diff < 0 || weeks_diff % interval != 0 {
                return Some(false);
            }
            let cand_wd = candidate.weekday().number_from_monday() as u8;
            if rule.weekdays.is_empty() {
                Some(cand_wd == anchor.weekday().number_from_monday() as u8)
            } else {
                Some(rule.weekdays.contains(&cand_wd))
            }
        }
        "monthly" => {
            let months_diff =
                (candidate.year() - anchor.year()) as i64 * 12 + (candidate.month() as i64 - anchor.month() as i64);
            if months_diff < 0 || months_diff % interval != 0 {
                return Some(false);
            }
            let max_d = days_in_month(candidate.year(), candidate.month());
            let target_d = anchor.day().min(max_d);
            Some(candidate.day() == target_d)
        }
        "yearly" => {
            let years_diff = (candidate.year() - anchor.year()) as i64;
            if years_diff < 0 || years_diff % interval != 0 || candidate.month() != anchor.month() {
                return Some(false);
            }
            let max_d = days_in_month(candidate.year(), candidate.month());
            let target_d = anchor.day().min(max_d);
            Some(candidate.day() == target_d)
        }
        _ => None,
    }
}

fn advance_recurring_reminder(
    todo: &mut TodoItem,
    rule: &RecurrenceRule,
    search_after_date: NaiveDate,
    time_hhmm: &str,
) {
    let Some(anchor) = todo.start_date.as_deref().and_then(parse_date_key) else {
        todo.reminder_fired = true;
        return;
    };
    let until = rule.until.as_deref().and_then(parse_date_key);
    let interval = rule.interval.unwrap_or(1).max(1) as u64;
    let max_lookahead = (400 * interval).min(4000);

    // Search forward for the next matching solar occurrence strictly after `search_after_date`
    for offset in 1..=max_lookahead {
        let Some(cand) = search_after_date.checked_add_days(chrono::Days::new(offset)) else {
            break;
        };
        if let Some(end_limit) = until {
            if cand > end_limit {
                todo.reminder_fired = true;
                return;
            }
        }
        match matches_solar_recurrence(rule, anchor, cand) {
            None => {
                // Handled by frontend lunar/holiday reconciler
                todo.reminder_fired = true;
                return;
            }
            Some(false) => continue,
            Some(true) => {
                let key = cand.format("%Y-%m-%d").to_string();
                if todo.excluded_dates.contains(&key) || todo.completed_dates.contains(&key) {
                    continue;
                }
                todo.reminder_at = Some(format!("{key}T{time_hhmm}"));
                todo.reminder_fired = false;
                return;
            }
        }
    }

    todo.reminder_fired = true;
}

fn collect_due_reminders_inner(data: &mut BbnoteData, now: NaiveDateTime) -> (Vec<String>, bool) {
    let mut fired_titles: Vec<String> = Vec::new();
    let mut changed = false;

    for todo in &mut data.todos {
        if todo.done || todo.reminder_fired {
            continue;
        }
        let Some(rem) = todo.reminder_at.clone() else {
            continue;
        };
        let Some(dt) = parse_reminder_datetime(&rem) else {
            continue;
        };

        let diff_secs = (now - dt).num_seconds();
        // Fire if due now and not older than 24 hours
        if diff_secs >= 0 && diff_secs < 86_400 {
            changed = true;
            if let Some(rule) = todo.recurrence.clone() {
                let occ_key = dt.date().format("%Y-%m-%d").to_string();
                let skipped_or_done = todo.completed_dates.contains(&occ_key)
                    || todo.excluded_dates.contains(&occ_key);
                if !skipped_or_done {
                    fired_titles.push(todo.title.clone());
                }
                let time_hhmm = rule
                    .reminder_time
                    .clone()
                    .unwrap_or_else(|| dt.format("%H:%M").to_string());
                advance_recurring_reminder(todo, &rule, dt.date(), &time_hhmm);
            } else {
                todo.reminder_fired = true;
                fired_titles.push(todo.title.clone());
            }
        } else if diff_secs >= 86_400 {
            // Recovery after PC sleep / shutdown > 24h: silently advance recurring reminder
            // to the next upcoming slot (including today if today's time has not passed yet)
            if let Some(rule) = todo.recurrence.clone() {
                changed = true;
                let time_hhmm = rule
                    .reminder_time
                    .clone()
                    .unwrap_or_else(|| dt.format("%H:%M").to_string());
                let today_candidate = format!("{}T{time_hhmm}", now.date().format("%Y-%m-%d"));
                let today_still_ahead = parse_reminder_datetime(&today_candidate)
                    .map(|today_dt| today_dt > now)
                    .unwrap_or(false);
                let search_after = if today_still_ahead {
                    now.date().pred_opt().unwrap_or(now.date())
                } else {
                    now.date()
                };
                advance_recurring_reminder(todo, &rule, search_after, &time_hhmm);
            }
        }
    }

    (fired_titles, changed)
}

#[cfg(test)]
fn collect_due_reminders(data: &mut BbnoteData, now: NaiveDateTime) -> Vec<String> {
    collect_due_reminders_inner(data, now).0
}

fn spawn_reminder_loop(app: AppHandle, storage: Arc<StorageManager>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(15));
        let now = chrono::Local::now().naive_local();
        let mut data = storage.get_data();
        let (fired_titles, changed) = collect_due_reminders_inner(&mut data, now);

        if changed {
            if let Ok(saved) = storage.save_data(data) {
                let _ = app.emit("bbnote://data-updated", saved);
            }
        }
        for title in fired_titles {
            let _ = app
                .notification()
                .builder()
                .title("小冰贴 · 日程提醒")
                .body(title)
                .show();
        }
    });
}

fn setup_tray(app: &AppHandle, ws: &WindowLocalState) -> tauri::Result<TrayHandles> {
    let show_todo = CheckMenuItem::with_id(
        app,
        "toggle_todo",
        "显示 待办与日历",
        true,
        ws.todo_calendar_visible,
        None::<&str>,
    )?;
    let show_notes = CheckMenuItem::with_id(
        app,
        "toggle_notes",
        "显示 便签",
        true,
        ws.notes_visible,
        None::<&str>,
    )?;
    let show_weather = CheckMenuItem::with_id(
        app,
        "toggle_weather",
        "显示 时钟与天气",
        true,
        ws.weather_clock_visible,
        None::<&str>,
    )?;
    let lock_all = CheckMenuItem::with_id(
        app,
        "toggle_lock_all",
        "锁定全部窗口",
        true,
        ws.todo_calendar_locked && ws.notes_locked && ws.weather_clock_locked,
        None::<&str>,
    )?;
    let reset_pos = MenuItem::with_id(app, "reset_pos", "恢复默认位置", true, None::<&str>)?;
    let open_settings = MenuItem::with_id(app, "open_settings", "偏好设置...", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出小冰贴", true, None::<&str>)?;

    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_todo,
            &show_notes,
            &show_weather,
            &sep1,
            &lock_all,
            &reset_pos,
            &open_settings,
            &sep2,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("bbnote-tray")
        .tooltip("小冰贴 (BBnote)")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle_todo" => toggle_window_visibility(app, WIN_TODO),
            "toggle_notes" => toggle_window_visibility(app, WIN_NOTES),
            "toggle_weather" => toggle_window_visibility(app, WIN_WEATHER),
            "toggle_lock_all" => toggle_lock_all(app),
            "reset_pos" => {
                let st = app.state::<AppState>();
                let _ = apply_default_positions(app, &st);
            }
            "open_settings" => {
                let st = app.state::<AppState>();
                let updated = st.storage.update_window_state(|ws| {
                    ws.todo_calendar_visible = true;
                });
                if let Some(win) = app.get_webview_window(WIN_TODO) {
                    let aot = updated
                        .as_ref()
                        .map(|ws| ws.todo_calendar_always_on_top)
                        .unwrap_or(false);
                    let _ = win.unminimize();
                    let _ = win.show();
                    desktop::reveal_desktop_window(&win, aot);
                    let _ = win.set_focus();
                }
                if let Ok(ws) = updated {
                    st.sync_tray_checks(&ws);
                    let _ = app.emit("bbnote://window-state-updated", ws);
                }
                // Only target Window A so NotesWindow does not open a duplicate Settings dialog
                let _ = app.emit_to(WIN_TODO, "bbnote://open-settings", ());
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                reveal_existing_windows(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;

    Ok(TrayHandles {
        show_todo,
        show_notes,
        show_weather,
        lock_all,
    })
}

fn initialize_windows(app: &AppHandle, state: &AppState) {
    let data = state.storage.get_data();
    let ws = state.storage.get_window_state();
    desktop::set_snow_roof_active(data.settings.snow_effect);

    if let Some(todo_win) = app.get_webview_window(WIN_TODO) {
        let work = logical_work_area(&todo_win);
        let (def_exp, def_col, def_notes, def_weather) = compute_default_geometries(&todo_win);

        let todo_geom = if ws.calendar_expanded {
            ws.todo_expanded_bounds
                .as_ref()
                .map(|g| clamp_geometry_to_work_area(g, work))
                .unwrap_or(def_exp)
        } else {
            ws.todo_collapsed_bounds
                .as_ref()
                .map(|g| clamp_geometry_to_work_area(g, work))
                .unwrap_or(def_col)
        };

        state.suppress_geom.store(true, Ordering::SeqCst);
        let _ = todo_win.set_min_size(Some(LogicalSize::new(
            if ws.calendar_expanded { 620.0 } else { 280.0 },
            300.0,
        )));
        apply_geometry(&todo_win, &todo_geom);
        let _ = todo_win.set_resizable(!ws.todo_calendar_locked);
        desktop::apply_window_blur(&todo_win, data.settings.blur_enabled, data.settings.opacity);
        desktop::configure_desktop_window(&todo_win, ws.todo_calendar_always_on_top);
        if ws.todo_calendar_visible {
            let _ = todo_win.show();
            // Re-assert desktop Z-order immediately after show so it starts below open windows
            desktop::configure_desktop_window(&todo_win, ws.todo_calendar_always_on_top);
        }

        if let Some(notes_win) = app.get_webview_window(WIN_NOTES) {
            let (wx, _wy, ww, _wh) = work;
            let def_exp_w = 660u32.min((ww - 40).max(520) as u32);
            let def_notes_exp = WindowGeometry {
                x: wx + ww - def_exp_w as i32 - 20,
                y: def_notes.y,
                width: def_exp_w,
                height: def_notes.height.max(420),
            };
            let notes_geom = if ws.notes_expanded {
                ws.notes_expanded_bounds
                    .as_ref()
                    .map(|g| clamp_geometry_to_work_area(g, work))
                    .unwrap_or(def_notes_exp)
            } else {
                ws.notes_bounds
                    .as_ref()
                    .map(|g| clamp_geometry_to_work_area(g, work))
                    .unwrap_or(def_notes)
            };
            let _ = notes_win.set_min_size(Some(LogicalSize::new(
                if ws.notes_expanded { 520.0 } else { 260.0 },
                280.0,
            )));
            apply_geometry(&notes_win, &notes_geom);
            let _ = notes_win.set_resizable(!ws.notes_locked);
            desktop::apply_window_blur(&notes_win, data.settings.blur_enabled, data.settings.opacity);
            desktop::configure_desktop_window(&notes_win, ws.notes_always_on_top);
            if ws.notes_visible {
                let _ = notes_win.show();
                desktop::configure_desktop_window(&notes_win, ws.notes_always_on_top);
            }
        }

        if let Some(weather_win) = app.get_webview_window(WIN_WEATHER) {
            let weather_geom = ws
                .weather_clock_bounds
                .as_ref()
                .map(|g| clamp_geometry_to_work_area(g, work))
                .unwrap_or(def_weather);
            apply_geometry(&weather_win, &weather_geom);
            let _ = weather_win.set_resizable(!ws.weather_clock_locked);
            desktop::apply_window_blur(
                &weather_win,
                data.settings.blur_enabled,
                data.settings.opacity,
            );
            desktop::configure_desktop_window(&weather_win, ws.weather_clock_always_on_top);
            if ws.weather_clock_visible {
                let _ = weather_win.show();
                desktop::configure_desktop_window(&weather_win, ws.weather_clock_always_on_top);
            }
        }
        state.suppress_geom.store(false, Ordering::SeqCst);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            reveal_existing_windows(app);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let storage = StorageManager::initialize(&handle)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

            let ws = storage.get_window_state();
            let tray_handles = setup_tray(&handle, &ws)?;

            let app_state = AppState {
                storage: Arc::clone(&storage),
                tray: Mutex::new(Some(tray_handles)),
                suppress_geom: AtomicBool::new(false),
            };
            // Manage AppState BEFORE initializing/showing windows so early WebView2 IPC
            // (`get_bootstrap`) and synchronous `WindowEvent::Resized` never hit unmanaged state.
            app.manage(app_state);
            let managed_state = app.state::<AppState>();
            initialize_windows(&handle, &managed_state);

            storage.start_watcher(handle.clone());
            spawn_reminder_loop(handle, storage);

            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label().to_string();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    // Hide to system tray instead of closing the widget process
                    api.prevent_close();
                    let _ = window.hide();
                    let app = window.app_handle();
                    let Some(state) = app.try_state::<AppState>() else {
                        return;
                    };
                    if let Ok(ws) = state.storage.update_window_state(|ws| {
                        if label == WIN_TODO {
                            ws.todo_calendar_visible = false;
                        } else if label == WIN_NOTES {
                            ws.notes_visible = false;
                        } else if label == WIN_WEATHER {
                            ws.weather_clock_visible = false;
                        }
                    }) {
                        state.sync_tray_checks(&ws);
                        let _ = app.emit("bbnote://window-state-updated", ws);
                    }
                }
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                    let app = window.app_handle();
                    let Some(state) = app.try_state::<AppState>() else {
                        return;
                    };
                    if state.suppress_geom.load(Ordering::SeqCst) {
                        return;
                    }
                    if let Some(w) = app.get_webview_window(&label) {
                        if !w.is_visible().unwrap_or(false) {
                            return;
                        }
                        if let Some(geom) = read_logical_geometry(&w) {
                            let _ = state.storage.update_window_state(|ws| {
                                if label == WIN_TODO {
                                    if ws.calendar_expanded {
                                        ws.todo_expanded_bounds = Some(geom);
                                    } else {
                                        ws.todo_collapsed_bounds = Some(geom);
                                    }
                                } else if label == WIN_NOTES {
                                    if ws.notes_expanded {
                                        ws.notes_expanded_bounds = Some(geom);
                                    } else {
                                        ws.notes_bounds = Some(geom);
                                    }
                                } else if label == WIN_WEATHER {
                                    ws.weather_clock_bounds = Some(geom);
                                }
                            });
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            save_data,
            set_window_locked,
            set_window_always_on_top,
            set_window_visible,
            toggle_calendar_expanded,
            toggle_notes_expanded,
            set_data_dir,
            export_backup,
            import_backup,
            set_autostart,
            get_autostart_status,
            reset_window_positions
        ])
        .run(tauri::generate_context!())
        .expect("运行小冰贴 (BBnote) 失败");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::TodoItem;

    fn sample_todo(id: &str, title: &str, reminder_at: Option<&str>, done: bool, fired: bool) -> TodoItem {
        TodoItem {
            id: id.to_string(),
            title: title.to_string(),
            content: None,
            done,
            pinned: false,
            created_at: "2026-12-03T08:00:00Z".to_string(),
            updated_at: "2026-12-03T08:00:00Z".to_string(),
            completed_at: None,
            start_date: Some("2026-12-03".to_string()),
            end_date: Some("2026-12-03".to_string()),
            color: None,
            reminder_at: reminder_at.map(|s| s.to_string()),
            reminder_fired: fired,
            calendar_only: false,
            recurrence: None,
            completed_dates: Vec::new(),
            excluded_dates: Vec::new(),
            category_id: None,
            sort_order: None,
        }
    }

    #[test]
    fn test_reminder_due_window_boundaries() {
        let now = chrono::NaiveDateTime::parse_from_str("2026-12-03T11:30:00", "%Y-%m-%dT%H:%M:%S")
            .unwrap();
        let mut data = BbnoteData::default();
        data.todos = vec![
            sample_todo("due-exact", "正点会议", Some("2026-12-03T11:30"), false, false),
            sample_todo("due-with-sec", "带秒提醒", Some("2026-12-03T11:29:45"), false, false),
            sample_todo("future", "未来一分钟", Some("2026-12-03T11:31"), false, false),
            sample_todo("done-item", "已完成不提醒", Some("2026-12-03T11:00"), true, false),
            sample_todo("already-fired", "已提醒过", Some("2026-12-03T11:00"), false, true),
            sample_todo("stale-old", "超24小时旧提醒", Some("2026-12-01T10:00"), false, false),
        ];

        let fired = collect_due_reminders(&mut data, now);
        assert_eq!(fired, vec!["正点会议", "带秒提醒"]);
        assert!(data.todos[0].reminder_fired);
        assert!(data.todos[1].reminder_fired);
        assert!(!data.todos[2].reminder_fired);
        assert!(!data.todos[3].reminder_fired);
        assert!(!data.todos[5].reminder_fired);

        // Second pass must NOT double-fire
        let fired_again = collect_due_reminders(&mut data, now);
        assert!(fired_again.is_empty());
    }

    #[test]
    fn test_clamp_geometry_keeps_window_inside_work_area() {
        let work = (0, 0, 1920, 1040);
        let offscreen = WindowGeometry {
            x: 3200,
            y: -500,
            width: 3000,
            height: 2000,
        };
        let clamped = clamp_geometry_to_work_area(&offscreen, work);
        assert!(clamped.x >= 4 && clamped.y >= 4);
        assert!(clamped.x + clamped.width as i32 <= 1920);
        assert!(clamped.y + clamped.height as i32 <= 1040);
    }

    #[test]
    fn test_resolve_reveal_targets_respects_visibility_and_falls_back() {
        let all_open = WindowLocalState {
            todo_calendar_visible: true,
            notes_visible: true,
            weather_clock_visible: true,
            ..Default::default()
        };
        assert_eq!(resolve_reveal_targets(&all_open), (true, true, true, false));

        let notes_and_weather_closed = WindowLocalState {
            todo_calendar_visible: true,
            notes_visible: false,
            weather_clock_visible: false,
            ..Default::default()
        };
        assert_eq!(
            resolve_reveal_targets(&notes_and_weather_closed),
            (true, false, false, false)
        );

        let only_weather_open = WindowLocalState {
            todo_calendar_visible: false,
            notes_visible: false,
            weather_clock_visible: true,
            ..Default::default()
        };
        assert_eq!(
            resolve_reveal_targets(&only_weather_open),
            (false, false, true, false)
        );

        let all_hidden = WindowLocalState {
            todo_calendar_visible: false,
            notes_visible: false,
            weather_clock_visible: false,
            ..Default::default()
        };
        assert_eq!(
            resolve_reveal_targets(&all_hidden),
            (true, false, false, true)
        );
    }

    #[test]
    fn test_recurring_reminder_advances_and_skips_completed_or_excluded() {
        let now = NaiveDateTime::parse_from_str("2026-12-04T09:30:00", "%Y-%m-%dT%H:%M:%S")
            .unwrap();

        // Weekly Mon(1)/Fri(5) starting 2026-12-04 (Fri), next Mon 2026-12-07 is excluded -> jumps to Fri 2026-12-11
        let mut weekly = sample_todo("rec-weekly", "写周报", Some("2026-12-04T09:30"), false, false);
        weekly.start_date = Some("2026-12-04".to_string());
        weekly.recurrence = Some(RecurrenceRule {
            frequency: "weekly".to_string(),
            interval: None,
            weekdays: vec![1, 5],
            until: None,
            reminder_time: Some("09:30".to_string()),
        });
        weekly.excluded_dates = vec!["2026-12-07".to_string()];

        // Daily task whose today (2026-12-04) was already completed -> should NOT notify, just advance to 2026-12-05
        let mut done_today = sample_todo("rec-daily", "每日打卡", Some("2026-12-04T09:30"), false, false);
        done_today.start_date = Some("2026-12-01".to_string());
        done_today.completed_dates = vec!["2026-12-04".to_string()];
        done_today.recurrence = Some(RecurrenceRule {
            frequency: "daily".to_string(),
            interval: None,
            weekdays: vec![],
            until: Some("2026-12-05".to_string()),
            reminder_time: Some("09:30".to_string()),
        });

        let mut data = BbnoteData::default();
        data.todos = vec![weekly, done_today];

        let (fired, changed) = collect_due_reminders_inner(&mut data, now);
        assert!(changed);
        assert_eq!(fired, vec!["写周报"]);
        assert_eq!(data.todos[0].reminder_at.as_deref(), Some("2026-12-11T09:30"));
        assert!(!data.todos[0].reminder_fired);
        assert_eq!(data.todos[1].reminder_at.as_deref(), Some("2026-12-05T09:30"));
        assert!(!data.todos[1].reminder_fired);
    }

    #[test]
    fn test_biweekly_interval_and_sleep_over_24h_recovery() {
        // Biweekly Friday starting 2026-12-04 -> next occurrence must be 2026-12-18
        let now_fire = NaiveDateTime::parse_from_str("2026-12-04T10:00:00", "%Y-%m-%dT%H:%M:%S")
            .unwrap();
        let mut biweekly = sample_todo("biweekly", "双周会", Some("2026-12-04T10:00"), false, false);
        biweekly.start_date = Some("2026-12-04".to_string());
        biweekly.recurrence = Some(RecurrenceRule {
            frequency: "weekly".to_string(),
            interval: Some(2),
            weekdays: vec![5],
            until: None,
            reminder_time: Some("10:00".to_string()),
        });

        // Daily reminder slept 25 hours (yesterday 08:00, now 09:30 -> >24h stale!)
        // Should NOT spam stale notification, and MUST advance to tomorrow 08:00 (since today 08:00 passed)
        let mut slept_past = sample_todo("slept-past", "晨间打卡", Some("2026-12-03T08:00"), false, false);
        slept_past.start_date = Some("2026-12-01".to_string());
        slept_past.recurrence = Some(RecurrenceRule {
            frequency: "daily".to_string(),
            interval: Some(1),
            weekdays: vec![],
            until: None,
            reminder_time: Some("08:00".to_string()),
        });

        // Daily reminder slept 72 hours (Dec 1 18:00, now Dec 4 10:00 -> today 18:00 is still ahead!)
        // Should silently arm for TODAY Dec 4 18:00!
        let mut slept_ahead = sample_todo("slept-ahead", "晚间复盘", Some("2026-12-01T18:00"), false, false);
        slept_ahead.start_date = Some("2026-12-01".to_string());
        slept_ahead.recurrence = Some(RecurrenceRule {
            frequency: "daily".to_string(),
            interval: Some(1),
            weekdays: vec![],
            until: None,
            reminder_time: Some("18:00".to_string()),
        });

        let mut data = BbnoteData::default();
        data.todos = vec![biweekly, slept_past, slept_ahead];

        let (fired, changed) = collect_due_reminders_inner(&mut data, now_fire);
        assert!(changed);
        assert_eq!(fired, vec!["双周会"]);
        assert_eq!(data.todos[0].reminder_at.as_deref(), Some("2026-12-18T10:00"));
        assert!(!data.todos[0].reminder_fired);
        assert_eq!(data.todos[1].reminder_at.as_deref(), Some("2026-12-05T08:00"));
        assert!(!data.todos[1].reminder_fired);
        assert_eq!(data.todos[2].reminder_at.as_deref(), Some("2026-12-04T18:00"));
        assert!(!data.todos[2].reminder_fired);
    }
}
