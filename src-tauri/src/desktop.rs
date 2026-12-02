use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
mod win_impl {
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::{Mutex, OnceLock};
    use tauri::WebviewWindow;
    use windows::core::w;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_EXCLUDED_FROM_PEEK, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_ROUND,
    };
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, FindWindowW, GetWindowLongPtrW, SetWindowLongPtrW,
        SetWindowPos, GWL_EXSTYLE, GWLP_HWNDPARENT, HWND_BOTTOM, HWND_TOPMOST, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WINDOWPOS, WM_NCDESTROY,
        WM_WINDOWPOSCHANGING, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    const SUBCLASS_ID: usize = 0xBB40_7E01;

    static WINDOW_MODES: OnceLock<Mutex<HashMap<isize, bool>>> = OnceLock::new();

    fn modes_map() -> &'static Mutex<HashMap<isize, bool>> {
        WINDOW_MODES.get_or_init(|| Mutex::new(HashMap::new()))
    }

    unsafe extern "system" fn enum_find_defview(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if let Ok(defview) = FindWindowExW(hwnd, HWND(std::ptr::null_mut()), w!("SHELLDLL_DefView"), None) {
            if !defview.0.is_null() {
                let target = &mut *(lparam.0 as *mut Option<HWND>);
                *target = Some(hwnd);
                return BOOL(0); // stop enumeration
            }
        }
        BOOL(1)
    }

    fn find_desktop_owner_hwnd() -> Option<HWND> {
        unsafe {
            // Fast path: Windows 11 24H2 and default Windows 10 keep SHELLDLL_DefView under Progman
            if let Ok(progman) = FindWindowW(w!("Progman"), None) {
                if !progman.0.is_null() {
                    if let Ok(defview) =
                        FindWindowExW(progman, HWND(std::ptr::null_mut()), w!("SHELLDLL_DefView"), None)
                    {
                        if !defview.0.is_null() {
                            return Some(progman);
                        }
                    }
                }

                // Fallback: locate the WorkerW currently hosting SHELLDLL_DefView
                let mut found: Option<HWND> = None;
                let _ = EnumWindows(
                    Some(enum_find_defview),
                    LPARAM(&mut found as *mut Option<HWND> as isize),
                );
                if found.is_some() {
                    return found;
                }

                if !progman.0.is_null() {
                    return Some(progman);
                }
            }
            None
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
        if umsg == WM_WINDOWPOSCHANGING {
            let always_on_top = modes_map()
                .lock()
                .ok()
                .and_then(|m| m.get(&(hwnd.0 as isize)).copied())
                .unwrap_or(false);

            if !always_on_top && lparam.0 != 0 {
                let wp = lparam.0 as *mut WINDOWPOS;
                // Whenever Windows tries to alter Z-order (e.g. clicking inside the widget),
                // keep the window pinned to the bottom layer directly above the desktop shell.
                if ((*wp).flags & SWP_NOZORDER).0 == 0 {
                    (*wp).hwndInsertAfter = HWND_BOTTOM;
                }
            }
        } else if umsg == WM_NCDESTROY {
            if let Ok(mut m) = modes_map().lock() {
                m.remove(&(hwnd.0 as isize));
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

        let already_registered = {
            let mut map = modes_map().lock().unwrap_or_else(|e| e.into_inner());
            let existed = map.contains_key(&key);
            map.insert(key, always_on_top);
            existed
        };

        unsafe {
            // Hide from Taskbar & Alt+Tab
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let new_style =
                (ex_style | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize);
            if new_style != ex_style {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_style);
            }

            // Exclude from Aero Peek wireframe hiding
            let exclude_peek: BOOL = BOOL(1);
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_EXCLUDED_FROM_PEEK,
                &exclude_peek as *const BOOL as *const c_void,
                std::mem::size_of::<BOOL>() as u32,
            );

            // Request clean native rounded corners on Windows 11 (harmless no-op on Win10)
            let corner_pref = DWMWCP_ROUND;
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner_pref as *const _ as *const c_void,
                std::mem::size_of_val(&corner_pref) as u32,
            );

            if !already_registered {
                let _ = SetWindowSubclass(hwnd, Some(desktop_subclass_proc), SUBCLASS_ID, 0);
            }

            if always_on_top {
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
                if let Some(owner) = find_desktop_owner_hwnd() {
                    SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner.0 as isize);
                }
                let _ = SetWindowPos(
                    hwnd,
                    HWND_BOTTOM,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }

    pub fn apply_surface_blur(window: &WebviewWindow, enabled: bool, opacity: f64) {
        if enabled && opacity >= 0.08 {
            // apply_blur gives smooth 60fps dragging on both Win10 and Win11 without Acrylic lag;
            // CSS rgba backdrop controls exact tint darkness smoothly.
            let _ = window_vibrancy::apply_blur(window, Some((14, 18, 26, 2)));
        } else {
            let _ = window_vibrancy::clear_blur(window);
        }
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

pub fn apply_window_blur(window: &WebviewWindow, enabled: bool, opacity: f64) {
    #[cfg(target_os = "windows")]
    win_impl::apply_surface_blur(window, enabled, opacity);

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, enabled, opacity);
    }
}
