use crate::models::{BbnoteData, LocalConfig, WindowLocalState};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const DATA_FILE_NAME: &str = "bbnote-data.json";
const LOCAL_CONFIG_NAME: &str = "local-config.json";
static TMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

pub struct StorageManager {
    config_path: PathBuf,
    default_data_dir: PathBuf,
    config: Mutex<LocalConfig>,
    data: Mutex<BbnoteData>,
    io_lock: Mutex<()>,
    last_self_write: Mutex<Option<Instant>>,
    watcher: Mutex<Option<RecommendedWatcher>>,
}

impl StorageManager {
    pub fn initialize(app: &AppHandle) -> Result<Arc<Self>, String> {
        let app_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
        let app_config_dir = app
            .path()
            .app_config_dir()
            .map_err(|e| format!("无法获取应用配置目录: {e}"))?;

        Self::initialize_with_dirs(app_config_dir, app_data_dir.join("data"))
    }

    pub fn initialize_with_dirs(
        app_config_dir: PathBuf,
        default_data_dir: PathBuf,
    ) -> Result<Arc<Self>, String> {
        fs::create_dir_all(&app_config_dir)
            .map_err(|e| format!("创建配置目录失败: {e}"))?;
        fs::create_dir_all(&default_data_dir)
            .map_err(|e| format!("创建默认存储目录失败: {e}"))?;

        let config_path = app_config_dir.join(LOCAL_CONFIG_NAME);

        let config: LocalConfig = if config_path.exists() {
            fs::read_to_string(&config_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        } else {
            let cfg = LocalConfig::default();
            let _ = write_json_atomic(&config_path, &cfg);
            cfg
        };

        let active_dir = resolve_active_dir(&config, &default_data_dir);
        let _ = fs::create_dir_all(&active_dir);
        let data_file = active_dir.join(DATA_FILE_NAME);

        let data: BbnoteData = if data_file.exists() {
            let mut loaded: BbnoteData = fs::read_to_string(&data_file)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            if loaded.version < 2 || loaded.settings.blur_enabled {
                loaded.version = 2;
                loaded.settings.blur_enabled = false;
                let _ = write_json_atomic(&data_file, &loaded);
            }
            loaded
        } else {
            let initial = BbnoteData::default();
            let _ = write_json_atomic(&data_file, &initial);
            initial
        };

        Ok(Arc::new(Self {
            config_path,
            default_data_dir,
            config: Mutex::new(config),
            data: Mutex::new(data),
            io_lock: Mutex::new(()),
            last_self_write: Mutex::new(None),
            watcher: Mutex::new(None),
        }))
    }

    pub fn active_data_dir(&self) -> PathBuf {
        let cfg = self.config.lock().unwrap_or_else(|e| e.into_inner());
        resolve_active_dir(&cfg, &self.default_data_dir)
    }

    pub fn is_custom_data_dir(&self) -> bool {
        let cfg = self.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.data_dir.as_ref().is_some_and(|p| !p.trim().is_empty())
    }

    pub fn get_data(&self) -> BbnoteData {
        self.data.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn get_window_state(&self) -> WindowLocalState {
        self.config
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .windows
            .clone()
    }

    pub fn save_data(&self, mut new_data: BbnoteData) -> Result<BbnoteData, String> {
        let _io_guard = self.io_lock.lock().unwrap_or_else(|e| e.into_inner());
        new_data.version = 2;
        new_data.settings.blur_enabled = false;
        new_data.updated_at = chrono::Local::now().to_rfc3339();

        let dir = self.active_data_dir();
        fs::create_dir_all(&dir).map_err(|e| format!("无法创建存储目录: {e}"))?;
        let file = dir.join(DATA_FILE_NAME);

        {
            let mut guard = self.last_self_write.lock().unwrap_or_else(|e| e.into_inner());
            *guard = Some(Instant::now());
        }

        write_json_atomic(&file, &new_data)?;

        {
            let mut d = self.data.lock().unwrap_or_else(|e| e.into_inner());
            *d = new_data.clone();
        }
        Ok(new_data)
    }

    pub fn update_window_state<F>(&self, updater: F) -> Result<WindowLocalState, String>
    where
        F: FnOnce(&mut WindowLocalState),
    {
        let _io_guard = self.io_lock.lock().unwrap_or_else(|e| e.into_inner());
        let (cfg_clone, state_clone) = {
            let mut cfg = self.config.lock().unwrap_or_else(|e| e.into_inner());
            updater(&mut cfg.windows);
            (cfg.clone(), cfg.windows.clone())
        };
        write_json_atomic(&self.config_path, &cfg_clone)?;
        Ok(state_clone)
    }

    pub fn switch_data_dir_core(&self, new_dir: Option<String>) -> Result<BbnoteData, String> {
        let _io_guard = self.io_lock.lock().unwrap_or_else(|e| e.into_inner());
        let normalized = new_dir.and_then(|s| {
            let trimmed = s.trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        });

        let target_dir = match &normalized {
            Some(custom) => PathBuf::from(custom),
            None => self.default_data_dir.clone(),
        };

        fs::create_dir_all(&target_dir)
            .map_err(|e| format!("无法访问或创建所选目录: {e}"))?;

        let target_file = target_dir.join(DATA_FILE_NAME);

        // If target directory already has valid synced data (e.g. from another PC via OneDrive),
        // preserve a local backup snapshot and load the synced data seamlessly.
        let resulting_data = if target_file.exists() {
            let content = fs::read_to_string(&target_file)
                .map_err(|e| format!("读取目标目录数据失败: {e}"))?;
            let mut parsed: BbnoteData = serde_json::from_str(&content)
                .map_err(|e| format!("目标目录中的 bbnote-data.json 格式无效: {e}"))?;
            parsed.version = 2;
            parsed.settings.blur_enabled = false;

            // Save a safety backup of prior local data in default dir before switching
            let backup_name = format!(
                "backup-before-switch-{}.json",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            );
            let _ = write_json_atomic(&self.default_data_dir.join(backup_name), &self.get_data());
            parsed
        } else {
            let current = self.get_data();
            {
                let mut guard = self.last_self_write.lock().unwrap_or_else(|e| e.into_inner());
                *guard = Some(Instant::now());
            }
            write_json_atomic(&target_file, &current)?;
            current
        };

        {
            let mut cfg = self.config.lock().unwrap_or_else(|e| e.into_inner());
            cfg.data_dir = normalized;
            write_json_atomic(&self.config_path, &*cfg)?;
        }

        {
            let mut d = self.data.lock().unwrap_or_else(|e| e.into_inner());
            *d = resulting_data.clone();
        }

        Ok(resulting_data)
    }

    pub fn change_data_dir(
        self: &Arc<Self>,
        app: &AppHandle,
        new_dir: Option<String>,
    ) -> Result<BbnoteData, String> {
        let resulting_data = self.switch_data_dir_core(new_dir)?;
        self.start_watcher(app.clone());
        Ok(resulting_data)
    }

    pub fn export_backup(&self, dest_path: &str) -> Result<(), String> {
        let _io_guard = self.io_lock.lock().unwrap_or_else(|e| e.into_inner());
        let data = self.get_data();
        write_json_atomic(Path::new(dest_path), &data)
    }

    pub fn import_backup(&self, src_path: &str) -> Result<BbnoteData, String> {
        let raw = fs::read_to_string(src_path).map_err(|e| format!("读取备份文件失败: {e}"))?;
        let parsed: BbnoteData =
            serde_json::from_str(&raw).map_err(|e| format!("备份文件格式不正确: {e}"))?;

        // Keep an automatic safety snapshot before overwriting
        {
            let _io_guard = self.io_lock.lock().unwrap_or_else(|e| e.into_inner());
            let backup_name = format!(
                "backup-before-import-{}.json",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            );
            let _ = write_json_atomic(&self.default_data_dir.join(backup_name), &self.get_data());
        }

        self.save_data(parsed)
    }

    pub fn start_watcher(self: &Arc<Self>, app: AppHandle) {
        let dir = self.active_data_dir();
        let manager = Arc::clone(self);

        let watcher_res = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
            let Ok(event) = res else {
                return;
            };
            let is_relevant = matches!(
                event.kind,
                EventKind::Modify(_) | EventKind::Create(_) | EventKind::Any
            );
            if !is_relevant {
                return;
            }
            let touches_data = event.paths.iter().any(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.eq_ignore_ascii_case(DATA_FILE_NAME))
            });
            if !touches_data {
                return;
            }

            // Ignore our own writes within 700ms
            if let Ok(guard) = manager.last_self_write.lock() {
                if let Some(t) = *guard {
                    if t.elapsed() < Duration::from_millis(700) {
                        return;
                    }
                }
            }

            // Wait briefly for sync clients (OneDrive / Nutstore) to finish flushing the file
            std::thread::sleep(Duration::from_millis(250));

            let file_path = manager.active_data_dir().join(DATA_FILE_NAME);
            if let Ok(raw) = fs::read_to_string(&file_path) {
                if let Ok(mut parsed) = serde_json::from_str::<BbnoteData>(&raw) {
                    parsed.settings.blur_enabled = false;
                    let changed = {
                        let mut cur = manager.data.lock().unwrap_or_else(|e| e.into_inner());
                        if cur.updated_at != parsed.updated_at {
                            *cur = parsed.clone();
                            true
                        } else {
                            false
                        }
                    };
                    if changed {
                        let _ = app.emit("bbnote://data-updated", parsed);
                    }
                }
            }
        });

        if let Ok(mut watcher) = watcher_res {
            if watcher.watch(&dir, RecursiveMode::NonRecursive).is_ok() {
                let mut guard = self.watcher.lock().unwrap_or_else(|e| e.into_inner());
                *guard = Some(watcher);
            }
        }
    }
}

fn resolve_active_dir(cfg: &LocalConfig, default_dir: &Path) -> PathBuf {
    if let Some(custom) = &cfg.data_dir {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    default_dir.to_path_buf()
}

fn write_json_atomic<T: serde::Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    let json = serde_json::to_string_pretty(value).map_err(|e| format!("序列化失败: {e}"))?;
    let seq = TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!(
        ".{}.{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("data"),
        std::process::id(),
        seq
    );
    let tmp_path = path.with_file_name(tmp_name);

    fs::write(&tmp_path, json.as_bytes()).map_err(|e| format!("写入临时文件失败: {e}"))?;

    // On Windows, fs::rename can fail if target is momentarily locked by sync clients (OneDrive).
    if fs::rename(&tmp_path, path).is_err() {
        let mut last_err = None;
        for _ in 0..3 {
            match fs::copy(&tmp_path, path) {
                Ok(_) => {
                    let _ = fs::remove_file(&tmp_path);
                    return Ok(());
                }
                Err(e) => {
                    last_err = Some(e);
                    std::thread::sleep(Duration::from_millis(80));
                }
            }
        }
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "写入目标文件失败: {}",
            last_err
                .map(|e| e.to_string())
                .unwrap_or_else(|| "未知错误".to_string())
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{NoteItem, TodoItem};

    fn make_temp_root(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "bbnote-test-{}-{}-{}",
            tag,
            std::process::id(),
            TMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn test_initialize_migrates_v1_blur_and_preserves_content() {
        let root = make_temp_root("migrate");
        let cfg_dir = root.join("cfg");
        let data_dir = root.join("data");
        fs::create_dir_all(&data_dir).unwrap();

        let v1_json = r#"{
          "version": 1,
          "updatedAt": "2026-12-01T10:00:00Z",
          "todos": [],
          "notes": [{
            "id": "n1",
            "title": "保留测试",
            "content": "内容不能丢",
            "tags": ["测试"],
            "pinned": true,
            "createdAt": "2026-12-01 10:00:00",
            "updatedAt": "2026-12-01 10:00:00"
          }],
          "settings": { "opacity": 0.42, "fontSize": "lg", "blurEnabled": true, "autostart": false }
        }"#;
        fs::write(data_dir.join(DATA_FILE_NAME), v1_json).unwrap();

        let mgr = StorageManager::initialize_with_dirs(cfg_dir, data_dir).unwrap();
        let d = mgr.get_data();
        assert_eq!(d.version, 2);
        assert!(!d.settings.blur_enabled);
        assert!((d.settings.opacity - 0.42).abs() < 1e-6);
        assert_eq!(d.notes.len(), 1);
        assert_eq!(d.notes[0].title, "保留测试");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_concurrent_rapid_writes_never_corrupt_json() {
        let root = make_temp_root("concurrent");
        let mgr = StorageManager::initialize_with_dirs(root.join("cfg"), root.join("data")).unwrap();

        let mut handles = Vec::new();
        for t in 0..4 {
            let m = Arc::clone(&mgr);
            handles.push(std::thread::spawn(move || {
                for i in 0..15 {
                    let mut d = m.get_data();
                    d.settings.opacity = ((t * 15 + i) % 95) as f64 / 100.0;
                    d.todos.push(TodoItem {
                        id: format!("t-{t}-{i}"),
                        title: format!("并发测试 {t}-{i}"),
                        content: None,
                        done: false,
                        pinned: false,
                        created_at: "2026-12-03T11:00:00Z".to_string(),
                        updated_at: "2026-12-03T11:00:00Z".to_string(),
                        completed_at: None,
                        start_date: None,
                        end_date: None,
                        color: None,
                        reminder_at: None,
                        reminder_fired: false,
                        calendar_only: false,
                        recurrence: None,
                        completed_dates: Vec::new(),
                        excluded_dates: Vec::new(),
                        category_id: None,
                        sort_order: None,
                    });
                    m.save_data(d).unwrap();
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }

        // Verify disk JSON is valid and clean (no leftover .tmp files)
        let raw = fs::read_to_string(mgr.active_data_dir().join(DATA_FILE_NAME)).unwrap();
        let parsed: BbnoteData = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.version, 2);

        let leftovers: Vec<_> = fs::read_dir(mgr.active_data_dir())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "leftover tmp files: {:?}", leftovers);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_switch_data_dir_sync_and_backup_restore() {
        let root = make_temp_root("syncdir");
        let default_data = root.join("data");
        let cloud_empty = root.join("onedrive-new");
        let cloud_existing = root.join("onedrive-other-pc");
        fs::create_dir_all(&cloud_existing).unwrap();

        let mgr = StorageManager::initialize_with_dirs(root.join("cfg"), default_data.clone()).unwrap();

        // 1. Switch to an empty cloud folder -> copies current data there
        let switched = mgr
            .switch_data_dir_core(Some(cloud_empty.to_string_lossy().to_string()))
            .unwrap();
        assert!(mgr.is_custom_data_dir());
        assert!(cloud_empty.join(DATA_FILE_NAME).exists());
        assert_eq!(switched.notes.len(), mgr.get_data().notes.len());

        // 2. Switch to another cloud folder that already has synced data from another PC
        let mut remote_data = BbnoteData::default();
        remote_data.notes = vec![NoteItem {
            id: "remote-1".to_string(),
            title: "另一台电脑的便签".to_string(),
            content: "同步成功".to_string(),
            content_html: None,
            color: None,
            tags: vec!["云端".to_string()],
            pinned: false,
            created_at: "2026-12-03 10:00:00".to_string(),
            updated_at: "2026-12-03 10:00:00".to_string(),
        }];
        write_json_atomic(&cloud_existing.join(DATA_FILE_NAME), &remote_data).unwrap();

        let loaded = mgr
            .switch_data_dir_core(Some(cloud_existing.to_string_lossy().to_string()))
            .unwrap();
        assert_eq!(loaded.notes.len(), 1);
        assert_eq!(loaded.notes[0].title, "另一台电脑的便签");

        // 3. Export backup + reject invalid JSON backup without corrupting live data
        let valid_bak = root.join("valid-backup.json");
        mgr.export_backup(&valid_bak.to_string_lossy()).unwrap();
        let bad_bak = root.join("bad-backup.json");
        fs::write(&bad_bak, "{ broken json ").unwrap();
        assert!(mgr.import_backup(&bad_bak.to_string_lossy()).is_err());
        assert_eq!(mgr.get_data().notes[0].title, "另一台电脑的便签");

        // 4. Reset back to default dir + import valid backup
        mgr.switch_data_dir_core(None).unwrap();
        assert!(!mgr.is_custom_data_dir());
        let restored = mgr.import_backup(&valid_bak.to_string_lossy()).unwrap();
        assert_eq!(restored.notes[0].title, "另一台电脑的便签");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_categories_backward_compatibility() {
        // Legacy JSON without `categories` or `categoryId` gets default categories
        let legacy_json = r#"{
          "version": 2,
          "updatedAt": "2026-12-01T10:00:00Z",
          "todos": [{
            "id": "legacy-1",
            "title": "旧版任务",
            "done": false,
            "pinned": false,
            "createdAt": "2026-12-01T10:00:00Z",
            "updatedAt": "2026-12-01T10:00:00Z"
          }],
          "notes": [],
          "settings": { "opacity": 0.42, "fontSize": "md", "blurEnabled": false, "autostart": false }
        }"#;
        let parsed_legacy: BbnoteData = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(parsed_legacy.categories.len(), 2);
        assert_eq!(parsed_legacy.categories[0].name, "工作");
        assert_eq!(parsed_legacy.categories[1].name, "生活");
        assert_eq!(parsed_legacy.todos[0].category_id, None);
        assert_eq!(parsed_legacy.todos[0].sort_order, None);
        assert!(parsed_legacy.countdowns.is_empty());

        // Explicit empty `categories: []` is preserved (user deleted all custom categories)
        let empty_cat_json = r#"{
          "version": 2,
          "updatedAt": "2026-12-01T10:00:00Z",
          "todos": [],
          "notes": [],
          "categories": [],
          "settings": { "opacity": 0.42, "fontSize": "md", "blurEnabled": false, "autostart": false }
        }"#;
        let parsed_empty: BbnoteData = serde_json::from_str(empty_cat_json).unwrap();
        assert!(parsed_empty.categories.is_empty());
        assert_eq!(parsed_empty.settings.weather_mode, "auto");
        assert!(parsed_empty.settings.weather_location.is_none());
        assert!(parsed_empty.settings.snow_effect);

        let snow_off_json = r#"{
          "opacity": 0.48,
          "fontSize": "md",
          "blurEnabled": false,
          "autostart": false,
          "snowEffect": false
        }"#;
        let parsed_snow_off: crate::models::AppSettings =
            serde_json::from_str(snow_off_json).unwrap();
        assert!(!parsed_snow_off.snow_effect);

        // Legacy WindowLocalState without weatherClock* fields defaults cleanly
        let legacy_win_json = r#"{
          "todoCalendarVisible": true,
          "notesVisible": false
        }"#;
        let parsed_win: crate::models::WindowLocalState =
            serde_json::from_str(legacy_win_json).unwrap();
        assert!(parsed_win.weather_clock_visible);
        assert!(!parsed_win.weather_clock_locked);
        assert!(!parsed_win.weather_clock_always_on_top);
        assert!(parsed_win.weather_clock_bounds.is_none());
        assert!(!parsed_win.notes_expanded);
        assert!(parsed_win.notes_expanded_bounds.is_none());

        // Legacy NoteItem without contentHtml / color deserializes cleanly, rich NoteItem round-trips
        let legacy_note_json = r#"{
          "id": "n1",
          "title": "旧纯文本便签",
          "content": "第一行\n第二行",
          "tags": ["入门"],
          "pinned": false,
          "createdAt": "2026-12-01 10:00:00",
          "updatedAt": "2026-12-01 10:00:00"
        }"#;
        let parsed_note: crate::models::NoteItem =
            serde_json::from_str(legacy_note_json).unwrap();
        assert!(parsed_note.content_html.is_none());
        assert!(parsed_note.color.is_none());

        let rich_note_json = r##"{
          "id": "n2",
          "title": "富文本便签",
          "content": "重点内容",
          "contentHtml": "<p><mark>重点</mark><strong>内容</strong></p>",
          "color": "#38BDF8",
          "tags": [],
          "pinned": true,
          "createdAt": "2026-12-05 10:00:00",
          "updatedAt": "2026-12-05 10:00:00"
        }"##;
        let parsed_rich: crate::models::NoteItem =
            serde_json::from_str(rich_note_json).unwrap();
        assert_eq!(
            parsed_rich.content_html.as_deref(),
            Some("<p><mark>重点</mark><strong>内容</strong></p>")
        );
        assert_eq!(parsed_rich.color.as_deref(), Some("#38BDF8"));

        // CountdownItem defaults and round-trip compatibility
        let countdown_json = r##"{
          "id": "cd-1",
          "title": "发薪日",
          "targetDate": "2026-12-15",
          "repeat": "monthly",
          "color": "#FBBF24",
          "pinned": true
        }"##;
        let parsed_cd: crate::models::CountdownItem =
            serde_json::from_str(countdown_json).unwrap();
        assert_eq!(parsed_cd.mode, "countdown");
        assert_eq!(parsed_cd.repeat, "monthly");
        assert!(parsed_cd.pinned);
    }
}
