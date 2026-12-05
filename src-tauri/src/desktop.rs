use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
mod win_impl {
    use std::collections::HashMap;
    use std::ffi::c_void;
    #[cfg(debug_assertions)]
    use std::fs::OpenOptions;
    #[cfg(debug_assertions)]
    use std::io::Write;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Mutex, Once, OnceLock};
    use tauri::WebviewWindow;
    use windows::core::w;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CLOAKED,
        DWMWA_COLOR_NONE, DWMWA_EXCLUDED_FROM_PEEK, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_DONOTROUND,
    };
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromRect, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL};
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, FindWindowW, GetClassNameW, GetCursorPos, GetWindow,
        GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindow,
        IsWindowVisible, KillTimer, SetTimer, SetWindowLongPtrW, SetWindowPos, ShowWindow,
        EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART,
        GWL_EXSTYLE, GWLP_HWNDPARENT, GWL_STYLE, GW_HWNDNEXT, GW_HWNDPREV, GW_OWNER,
        HTLEFT, HTRIGHT, HTTOPLEFT, HTTOPRIGHT, HWND_NOTOPMOST, HWND_TOPMOST, SC_MINIMIZE,
        SIZE_MINIMIZED, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
        SW_RESTORE, SW_SHOWNOACTIVATE, WINDOWPOS, WINEVENT_OUTOFCONTEXT, WM_ENTERSIZEMOVE,
        WM_EXITSIZEMOVE, WM_MOVING, WM_NCDESTROY, WM_NCHITTEST, WM_SIZE, WM_SYSCOMMAND,
        WM_TIMER, WM_WINDOWPOSCHANGING, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
        WS_MINIMIZEBOX, WS_THICKFRAME,
    };

    const SUBCLASS_ID: usize = 0xBB40_7E02;
    const WATCHDOG_TIMER_ID: usize = 0xBB40_7E99;

    #[derive(Clone, Copy)]
    struct DragAnchor {
        cursor: POINT,
        rect: RECT,
    }

    static WINDOW_MODES: OnceLock<Mutex<HashMap<isize, bool>>> = OnceLock::new();
    static DRAG_ANCHORS: OnceLock<Mutex<HashMap<isize, DragAnchor>>> = OnceLock::new();
    static HOOK_INIT: Once = Once::new();
    static IN_ZORDER_UPDATE: AtomicBool = AtomicBool::new(false);
    static SNOW_ROOF_ACTIVE: AtomicBool = AtomicBool::new(true);

    pub fn set_snow_roof_active(active: bool) {
        SNOW_ROOF_ACTIVE.store(active, Ordering::Relaxed);
    }

    fn modes_map() -> &'static Mutex<HashMap<isize, bool>> {
        WINDOW_MODES.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn drag_anchors() -> &'static Mutex<HashMap<isize, DragAnchor>> {
        DRAG_ANCHORS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    #[cfg(debug_assertions)]
    fn debug_log(msg: &str) {
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(std::env::temp_dir().join("bbnote-desktop.log"))
        {
            let _ = writeln!(file, "[{}] {}", chrono::Local::now().format("%H:%M:%S"), msg);
        }
    }

    #[cfg(not(debug_assertions))]
    fn debug_log(_msg: &str) {}

    unsafe fn window_class_name(hwnd: HWND) -> String {
        let mut buf = [0u16; 128];
        let len = GetClassNameW(hwnd, &mut buf);
        if len > 0 {
            String::from_utf16_lossy(&buf[..len as usize])
        } else {
            String::new()
        }
    }

    unsafe fn is_cloaked(hwnd: HWND) -> bool {
        let mut cloaked: u32 = 0;
        let ok = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        )
        .is_ok();
        ok && cloaked != 0
    }

    unsafe fn has_visible_area(hwnd: HWND) -> bool {
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_ok() {
            (r.right - r.left) > 40 && (r.bottom - r.top) > 40 && r.left > -10_000 && r.top > -10_000
        } else {
            false
        }
    }

    unsafe fn belongs_to_self_process(hwnd: HWND) -> bool {
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        pid == std::process::id()
    }

    unsafe extern "system" fn enum_find_defview(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if let Ok(defview) =
            FindWindowExW(hwnd, HWND(std::ptr::null_mut()), w!("SHELLDLL_DefView"), None)
        {
            if !defview.0.is_null() {
                let target = &mut *(lparam.0 as *mut Option<HWND>);
                *target = Some(hwnd);
                return BOOL(0);
            }
        }
        BOOL(1)
    }

    unsafe fn find_desktop_icon_host() -> Option<HWND> {
        let mut found: Option<HWND> = None;
        let _ = EnumWindows(
            Some(enum_find_defview),
            LPARAM(&mut found as *mut Option<HWND> as isize),
        );
        if found.is_some() {
            return found;
        }
        if let Ok(progman) = FindWindowW(w!("Progman"), None) {
            if !progman.0.is_null() {
                return Some(progman);
            }
        }
        None
    }

    /// Computes the exact `hwndInsertAfter` handle that places a BBnote window immediately
    /// ABOVE the desktop icon layer (and above Wallpaper Engine), while remaining BELOW
    /// real visible application windows. Skips hidden helper/tool windows (such as Tao's
    /// internal event target window) so we never slip behind invisible shells.
    unsafe fn compute_desktop_insert_after(self_hwnd: HWND) -> HWND {
        let Some(desktop_host) = find_desktop_icon_host() else {
            return HWND_NOTOPMOST;
        };

        let mut cur = GetWindow(desktop_host, GW_HWNDPREV).unwrap_or(HWND(std::ptr::null_mut()));
        let mut steps = 0;
        while !cur.0.is_null() && steps < 512 {
            steps += 1;
            if cur != self_hwnd
                && !belongs_to_self_process(cur)
                && IsWindowVisible(cur).as_bool()
                && !IsIconic(cur).as_bool()
                && !is_cloaked(cur)
                && has_visible_area(cur)
            {
                let ex = GetWindowLongPtrW(cur, GWL_EXSTYLE);
                let is_tool = (ex & WS_EX_TOOLWINDOW.0 as isize) != 0;
                if !is_tool {
                    let cls = window_class_name(cur);
                    let is_ignored = cls == "WorkerW"
                        || cls == "Progman"
                        || cls == "Shell_TrayWnd"
                        || cls == "Shell_SecondaryTrayWnd"
                        || cls == "Tao Thread Event Target"
                        || cls == "Windows.UI.Core.CoreWindow"
                        || cls == "EdgeUiInputTopWndClass";
                    if !is_ignored {
                        if (ex & WS_EX_TOPMOST.0 as isize) != 0 {
                            return HWND_NOTOPMOST;
                        }
                        return cur;
                    }
                }
            }
            cur = GetWindow(cur, GW_HWNDPREV).unwrap_or(HWND(std::ptr::null_mut()));
        }

        HWND_NOTOPMOST
    }

    unsafe fn is_behind_desktop_host(hwnd: HWND) -> bool {
        let Some(desktop_host) = find_desktop_icon_host() else {
            return false;
        };
        let mut cur = GetWindow(desktop_host, GW_HWNDNEXT).unwrap_or(HWND(std::ptr::null_mut()));
        let mut steps = 0;
        while !cur.0.is_null() && steps < 256 {
            steps += 1;
            if cur == hwnd {
                return true;
            }
            cur = GetWindow(cur, GW_HWNDNEXT).unwrap_or(HWND(std::ptr::null_mut()));
        }
        false
    }

    unsafe fn ensure_not_minimized(hwnd: HWND) {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
    }

    /// Binds `GWLP_HWNDPARENT` (owner, not child) to the live desktop shell window hosting
    /// `SHELLDLL_DefView` (`Progman` on Win11 24H2 or `WorkerW` on Win10).
    /// Windows DWM keeps desktop-owned top-level windows visible right above the wallpaper
    /// and icons across `Win + D` (Show Desktop) without minimizing or hiding them.
    unsafe fn ensure_desktop_owner(hwnd: HWND) -> Option<HWND> {
        let host = find_desktop_icon_host()?;
        let cur_owner = GetWindow(hwnd, GW_OWNER).unwrap_or(HWND(std::ptr::null_mut()));
        if cur_owner != host {
            SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, host.0 as isize);
        }
        Some(host)
    }

    unsafe fn place_above_desktop_now(hwnd: HWND, force_top_of_normal: bool) {
        if !IsWindow(hwnd).as_bool() || !IsWindowVisible(hwnd).as_bool() {
            return;
        }
        ensure_not_minimized(hwnd);
        let _ = ensure_desktop_owner(hwnd);
        let insert_after = if force_top_of_normal {
            HWND_NOTOPMOST
        } else {
            compute_desktop_insert_after(hwnd)
        };
        IN_ZORDER_UPDATE.store(true, Ordering::SeqCst);
        let _ = SetWindowPos(
            hwnd,
            insert_after,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
        IN_ZORDER_UPDATE.store(false, Ordering::SeqCst);
    }

    fn restore_all_desktop_widgets(force_top_of_normal: bool) {
        let desktop_windows: Vec<isize> = modes_map()
            .lock()
            .map(|m| {
                m.iter()
                    .filter(|(_, &aot)| !aot)
                    .map(|(&k, _)| k)
                    .collect()
            })
            .unwrap_or_default();

        unsafe {
            for key in desktop_windows {
                let h = HWND(key as *mut c_void);
                place_above_desktop_now(h, force_top_of_normal);
            }
        }
    }

    /// Global WinEvent hook: handles Win+D Show Desktop (both foreground switch to Progman/WorkerW
    /// AND Win+D global minimize sweeps) so BBnote widgets NEVER vanish or get buried behind desktop.
    unsafe extern "system" fn shell_event_proc(
        _hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        _id_object: i32,
        _id_child: i32,
        _thread: u32,
        _time: u32,
    ) {
        if event == EVENT_SYSTEM_MINIMIZESTART || event == EVENT_SYSTEM_MINIMIZEEND {
            if !hwnd.0.is_null() && belongs_to_self_process(hwnd) {
                ensure_not_minimized(hwnd);
                place_above_desktop_now(hwnd, false);
            }
            return;
        }

        if event == EVENT_SYSTEM_FOREGROUND && !hwnd.0.is_null() {
            let cls = window_class_name(hwnd);
            let is_desktop_focus = cls == "Progman"
                || cls == "WorkerW"
                || cls == "SHELLDLL_DefView"
                || cls == "SysListView32";
            if is_desktop_focus {
                restore_all_desktop_widgets(true);
            }
        }
    }

    fn ensure_shell_hooks() {
        HOOK_INIT.call_once(|| unsafe {
            let h1 = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(shell_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
            let h2 = SetWinEventHook(
                EVENT_SYSTEM_MINIMIZESTART,
                EVENT_SYSTEM_MINIMIZEEND,
                None,
                Some(shell_event_proc),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
            debug_log(&format!(
                "Shell hooks installed: fg={:?}, min={:?}",
                !h1.is_invalid(),
                !h2.is_invalid()
            ));
        });
    }

    unsafe fn apply_magnetic_edge_snap(hwnd: HWND, rect: &mut RECT) {
        if (GetAsyncKeyState(VK_CONTROL.0 as i32) as u16 & 0x8000) != 0 {
            return;
        }

        let w = rect.right - rect.left;
        let h = rect.bottom - rect.top;
        if w <= 0 || h <= 0 {
            return;
        }

        let dpi = GetDpiForWindow(hwnd);
        let sf = if dpi > 0 { dpi as f64 / 96.0 } else { 1.0 };
        let snap = (20.0 * sf).round() as i32;
        let peer_gap = (10.0 * sf).round() as i32;

        let mut snapped_x = false;
        let mut snapped_y = false;

        let hmon = MonitorFromRect(rect as *const RECT, MONITOR_DEFAULTTONEAREST);
        if !hmon.is_invalid() {
            let mut mi = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(hmon, &mut mi).as_bool() {
                let wa = mi.rcWork;
                if (rect.left - wa.left).abs() <= snap {
                    rect.left = wa.left;
                    rect.right = wa.left + w;
                    snapped_x = true;
                } else if (rect.right - wa.right).abs() <= snap {
                    rect.right = wa.right;
                    rect.left = wa.right - w;
                    snapped_x = true;
                }

                if (rect.top - wa.top).abs() <= snap {
                    rect.top = wa.top;
                    rect.bottom = wa.top + h;
                    snapped_y = true;
                } else if (rect.bottom - wa.bottom).abs() <= snap {
                    rect.bottom = wa.bottom;
                    rect.top = wa.bottom - h;
                    snapped_y = true;
                }
            }
        }

        let self_key = hwnd.0 as isize;
        let peers: Vec<isize> = modes_map()
            .lock()
            .map(|m| m.keys().copied().filter(|&k| k != self_key).collect())
            .unwrap_or_default();

        for peer_key in peers {
            let peer_hwnd = HWND(peer_key as *mut c_void);
            if !IsWindow(peer_hwnd).as_bool() || !IsWindowVisible(peer_hwnd).as_bool() {
                continue;
            }
            let mut other = RECT::default();
            if GetWindowRect(peer_hwnd, &mut other).is_err() {
                continue;
            }

            let near_vertical =
                rect.bottom >= other.top - snap * 2 && rect.top <= other.bottom + snap * 2;
            let near_horizontal =
                rect.right >= other.left - snap * 2 && rect.left <= other.right + snap * 2;

            if !snapped_x && near_vertical {
                if (rect.left - other.left).abs() <= snap {
                    rect.left = other.left;
                    rect.right = other.left + w;
                    snapped_x = true;
                } else if (rect.right - other.right).abs() <= snap {
                    rect.right = other.right;
                    rect.left = other.right - w;
                    snapped_x = true;
                } else if (rect.left - (other.right + peer_gap)).abs() <= snap {
                    rect.left = other.right + peer_gap;
                    rect.right = rect.left + w;
                    snapped_x = true;
                } else if (rect.right - (other.left - peer_gap)).abs() <= snap {
                    rect.right = other.left - peer_gap;
                    rect.left = rect.right - w;
                    snapped_x = true;
                }
            }

            if !snapped_y && near_horizontal {
                if (rect.top - other.top).abs() <= snap {
                    rect.top = other.top;
                    rect.bottom = other.top + h;
                    snapped_y = true;
                } else if (rect.bottom - other.bottom).abs() <= snap {
                    rect.bottom = other.bottom;
                    rect.top = other.bottom - h;
                    snapped_y = true;
                } else if (rect.top - (other.bottom + peer_gap)).abs() <= snap {
                    rect.top = other.bottom + peer_gap;
                    rect.bottom = rect.top + h;
                    snapped_y = true;
                } else if (rect.bottom - (other.top - peer_gap)).abs() <= snap {
                    rect.bottom = other.top - peer_gap;
                    rect.top = rect.bottom - h;
                    snapped_y = true;
                }
            }
        }
    }

    unsafe extern "system" fn desktop_subclass_proc(
        hwnd: HWND,
        umsg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        uid_subclass: usize,
        _dw_ref_data: usize,
    ) -> LRESULT {
        if umsg == WM_TIMER && wparam.0 == WATCHDOG_TIMER_ID {
            let always_on_top = modes_map()
                .lock()
                .ok()
                .and_then(|m| m.get(&(hwnd.0 as isize)).copied())
                .unwrap_or(false);
            if !always_on_top && IsWindowVisible(hwnd).as_bool() {
                let owner_changed = find_desktop_icon_host()
                    .map(|host| {
                        let cur_owner =
                            GetWindow(hwnd, GW_OWNER).unwrap_or(HWND(std::ptr::null_mut()));
                        cur_owner != host
                    })
                    .unwrap_or(false);
                if owner_changed || IsIconic(hwnd).as_bool() || is_behind_desktop_host(hwnd) {
                    place_above_desktop_now(hwnd, false);
                }
            }
            return LRESULT(0);
        } else if umsg == WM_SYSCOMMAND && ((wparam.0 & 0xFFF0) == SC_MINIMIZE as usize) {
            // Desktop widgets should never minimize on Win+D or minimize commands
            return LRESULT(0);
        } else if umsg == WM_SIZE && wparam.0 == SIZE_MINIMIZED as usize {
            ensure_not_minimized(hwnd);
            place_above_desktop_now(hwnd, false);
            return LRESULT(0);
        } else if umsg == WM_ENTERSIZEMOVE {
            let mut cursor = POINT::default();
            let mut wr = RECT::default();
            if GetCursorPos(&mut cursor).is_ok() && GetWindowRect(hwnd, &mut wr).is_ok() {
                if let Ok(mut anchors) = drag_anchors().lock() {
                    anchors.insert(hwnd.0 as isize, DragAnchor { cursor, rect: wr });
                }
            }
        } else if umsg == WM_EXITSIZEMOVE {
            if let Ok(mut anchors) = drag_anchors().lock() {
                anchors.remove(&(hwnd.0 as isize));
            }
        } else if umsg == WM_MOVING && lparam.0 != 0 {
            let rect = &mut *(lparam.0 as *mut RECT);
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;

            let mut cur_cursor = POINT::default();
            if GetCursorPos(&mut cur_cursor).is_ok() {
                let anchor = {
                    let mut anchors = drag_anchors().lock().unwrap_or_else(|e| e.into_inner());
                    *anchors.entry(hwnd.0 as isize).or_insert(DragAnchor {
                        cursor: cur_cursor,
                        rect: *rect,
                    })
                };
                rect.left = anchor.rect.left + (cur_cursor.x - anchor.cursor.x);
                rect.top = anchor.rect.top + (cur_cursor.y - anchor.cursor.y);
                rect.right = rect.left + w;
                rect.bottom = rect.top + h;
            }

            apply_magnetic_edge_snap(hwnd, rect);
        } else if umsg == WM_WINDOWPOSCHANGING && !IN_ZORDER_UPDATE.load(Ordering::SeqCst) {
            let always_on_top = modes_map()
                .lock()
                .ok()
                .and_then(|m| m.get(&(hwnd.0 as isize)).copied())
                .unwrap_or(false);

            if !always_on_top && lparam.0 != 0 {
                let wp = lparam.0 as *mut WINDOWPOS;
                if ((*wp).flags & SWP_NOZORDER).0 == 0 {
                    (*wp).hwndInsertAfter = compute_desktop_insert_after(hwnd);
                }
            }
        } else if umsg == WM_NCHITTEST {
            let res = DefSubclassProc(hwnd, umsg, wparam, lparam);
            if SNOW_ROOF_ACTIVE.load(Ordering::Relaxed)
                && (GetWindowLongPtrW(hwnd, GWL_STYLE) & WS_THICKFRAME.0 as isize) != 0
            {
                let hit = res.0 as u32;
                if hit == HTLEFT || hit == HTRIGHT {
                    let pt_y = ((lparam.0 >> 16) & 0xFFFF) as i16 as i32;
                    let mut wr = RECT::default();
                    if GetWindowRect(hwnd, &mut wr).is_ok() {
                        let dpi = GetDpiForWindow(hwnd);
                        let sf = if dpi > 0 { dpi as f64 / 96.0 } else { 1.0 };
                        let local_y = pt_y - wr.top;
                        let top_inset = (7.0 * sf).round() as i32;
                        let top_margin = (5.0 * sf).round() as i32;
                        let corner_reach = (14.0 * sf).round() as i32;
                        if local_y >= top_inset - top_margin && local_y <= top_inset + corner_reach
                        {
                            return LRESULT(if hit == HTLEFT {
                                HTTOPLEFT as isize
                            } else {
                                HTTOPRIGHT as isize
                            });
                        }
                    }
                }
            }
            return res;
        } else if umsg == WM_NCDESTROY {
            let _ = KillTimer(hwnd, WATCHDOG_TIMER_ID);
            if let Ok(mut m) = modes_map().lock() {
                m.remove(&(hwnd.0 as isize));
            }
            if let Ok(mut anchors) = drag_anchors().lock() {
                anchors.remove(&(hwnd.0 as isize));
            }
            let _ = RemoveWindowSubclass(hwnd, Some(desktop_subclass_proc), uid_subclass);
        }

        DefSubclassProc(hwnd, umsg, wparam, lparam)
    }

    pub fn configure_window(window: &WebviewWindow, always_on_top: bool) {
        let Ok(raw_hwnd) = window.hwnd() else {
            return;
        };
        let hwnd = HWND(raw_hwnd.0 as *mut c_void);
        let key = hwnd.0 as isize;

        ensure_shell_hooks();

        let already_registered = {
            let mut map = modes_map().lock().unwrap_or_else(|e| e.into_inner());
            let existed = map.contains_key(&key);
            map.insert(key, always_on_top);
            existed
        };

        unsafe {
            // Remove WS_MINIMIZEBOX so Windows Shell Win+D skips minimizing this widget
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            let new_base_style = style & !(WS_MINIMIZEBOX.0 as isize);
            if new_base_style != style {
                SetWindowLongPtrW(hwnd, GWL_STYLE, new_base_style);
            }

            // Hide from Taskbar & Alt+Tab
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let new_style =
                (ex_style | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize);
            if new_style != ex_style {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
            }

            let exclude_peek: BOOL = BOOL(1);
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_EXCLUDED_FROM_PEEK,
                &exclude_peek as *const BOOL as *const c_void,
                std::mem::size_of::<BOOL>() as u32,
            );

            // Disable Win11 DWM outer rounding & 1px frame border so our CSS glass card
            // renders its own 12px corners and the transparent top snow-roof sky stays invisible.
            let corner_pref = DWMWCP_DONOTROUND;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner_pref as *const _ as *const c_void,
                std::mem::size_of_val(&corner_pref) as u32,
            );

            let border_none: u32 = DWMWA_COLOR_NONE;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_BORDER_COLOR,
                &border_none as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            );

            if !already_registered {
                let _ = SetWindowSubclass(hwnd, Some(desktop_subclass_proc), SUBCLASS_ID, 0);
                let _ = SetTimer(hwnd, WATCHDOG_TIMER_ID, 280, None);
            }

            ensure_not_minimized(hwnd);

            IN_ZORDER_UPDATE.store(true, Ordering::SeqCst);
            if always_on_top {
                // Detach from desktop owner so pinned window can float above all apps
                SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            } else {
                // Bind owner to desktop shell host (Progman / WorkerW holding SHELLDLL_DefView)
                // so Windows DWM keeps BBnote visible above desktop & Wallpaper Engine across Win+D!
                let host = ensure_desktop_owner(hwnd);
                let host_cls = host.map(|h| window_class_name(h)).unwrap_or_default();
                let actual_owner = GetWindow(hwnd, GW_OWNER).unwrap_or(HWND(std::ptr::null_mut()));
                let insert_after = compute_desktop_insert_after(hwnd);
                let after_cls = if !insert_after.0.is_null() && insert_after != HWND_NOTOPMOST {
                    window_class_name(insert_after)
                } else {
                    "HWND_NOTOPMOST".to_string()
                };
                let mut r = RECT::default();
                let _ = GetWindowRect(hwnd, &mut r);
                debug_log(&format!(
                    "win={} vis={} iconic={} owner={:?} host={:?}[{}] after=[{}] rect=({},{},{},{})",
                    window.label(),
                    IsWindowVisible(hwnd).as_bool(),
                    IsIconic(hwnd).as_bool(),
                    actual_owner.0,
                    host.map(|h| h.0),
                    host_cls,
                    after_cls,
                    r.left,
                    r.top,
                    r.right,
                    r.bottom
                ));
                let _ = SetWindowPos(
                    hwnd,
                    insert_after,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
            IN_ZORDER_UPDATE.store(false, Ordering::SeqCst);
        }
    }

    pub fn reveal_window_now(window: &WebviewWindow, always_on_top: bool) {
        let Ok(raw_hwnd) = window.hwnd() else {
            return;
        };
        let hwnd = HWND(raw_hwnd.0 as *mut c_void);
        unsafe {
            ensure_not_minimized(hwnd);
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            IN_ZORDER_UPDATE.store(true, Ordering::SeqCst);
            let _ = SetWindowPos(
                hwnd,
                if always_on_top {
                    HWND_TOPMOST
                } else {
                    HWND_NOTOPMOST
                },
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
            IN_ZORDER_UPDATE.store(false, Ordering::SeqCst);
        }
    }

    pub fn apply_surface_blur(window: &WebviewWindow, _enabled: bool, _opacity: f64) {
        let _ = window_vibrancy::clear_blur(window);
        let _ = window_vibrancy::clear_acrylic(window);
    }
}

pub fn configure_desktop_window(window: &WebviewWindow, always_on_top: bool) {
    #[cfg(target_os = "windows")]
    win_impl::configure_window(window, always_on_top);

    #[cfg(not(target_os = "windows"))]
    {
        let _ = window.set_always_on_top(always_on_top);
    }
}

pub fn reveal_desktop_window(window: &WebviewWindow, always_on_top: bool) {
    #[cfg(target_os = "windows")]
    win_impl::reveal_window_now(window, always_on_top);

    #[cfg(not(target_os = "windows"))]
    {
        let _ = window.show();
        let _ = window.unminimize();
    }
}

pub fn set_snow_roof_active(active: bool) {
    #[cfg(target_os = "windows")]
    win_impl::set_snow_roof_active(active);

    #[cfg(not(target_os = "windows"))]
    {
        let _ = active;
    }
}

pub fn apply_window_blur(window: &WebviewWindow, enabled: bool, opacity: f64) {
    #[cfg(target_os = "windows")]
    win_impl::apply_surface_blur(window, enabled, opacity);

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, enabled, opacity);
    }
}
