use crate::models::{BbnoteData, LocalConfig, WindowLocalState};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const DATA_FILE_NAME: &str = "bbnote-data.json";
const LOCAL_CONFIG_NAME: &str = "local-config.json";

pub struct StorageManager {
    config_path: PathBuf,
    default_data_dir: PathBuf,
    config: Mutex<LocalConfig>,
    data: Mutex<BbnoteData>,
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

        fs::create_dir_all(&app_data_dir)
            .map_err(|e| format!("创建数据目录失败: {e}"))?;
        fs::create_dir_all(&app_config_dir)
            .map_err(|e| format!("创建配置目录失败: {e}"))?;

        let config_path = app_config_dir.join(LOCAL_CONFIG_NAME);
        let default_data_dir = app_data_dir.join("data");
        fs::create_dir_all(&default_data_dir)
            .map_err(|e| format!("创建默认存储目录失败: {e}"))?;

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
            // Migrate v1 -> v2: disable Windows DWM blur by default for smooth 0%-95% linear opacity
            if loaded.version < 2 {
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
        new_data.version = 2;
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
        let (cfg_clone, state_clone) = {
            let mut cfg = self.config.lock().unwrap_or_else(|e| e.into_inner());
            updater(&mut cfg.windows);
            (cfg.clone(), cfg.windows.clone())
        };
        write_json_atomic(&self.config_path, &cfg_clone)?;
        Ok(state_clone)
    }

    pub fn change_data_dir(
        self: &Arc<Self>,
        app: &AppHandle,
        new_dir: Option<String>,
    ) -> Result<BbnoteData, String> {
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
            let parsed: BbnoteData = serde_json::from_str(&content)
                .map_err(|e| format!("目标目录中的 bbnote-data.json 格式无效: {e}"))?;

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

        self.start_watcher(app.clone());
        Ok(resulting_data)
    }

    pub fn export_backup(&self, dest_path: &str) -> Result<(), String> {
        let data = self.get_data();
        write_json_atomic(Path::new(dest_path), &data)
    }

    pub fn import_backup(&self, src_path: &str) -> Result<BbnoteData, String> {
        let raw = fs::read_to_string(src_path).map_err(|e| format!("读取备份文件失败: {e}"))?;
        let parsed: BbnoteData =
            serde_json::from_str(&raw).map_err(|e| format!("备份文件格式不正确: {e}"))?;

        // Keep an automatic safety snapshot before overwriting
        let backup_name = format!(
            "backup-before-import-{}.json",
            chrono::Local::now().format("%Y%m%d-%H%M%S")
        );
        let _ = write_json_atomic(&self.default_data_dir.join(backup_name), &self.get_data());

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
                if let Ok(parsed) = serde_json::from_str::<BbnoteData>(&raw) {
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
    let tmp_name = format!(
        ".{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("data"),
        std::process::id()
    );
    let tmp_path = path.with_file_name(tmp_name);

    fs::write(&tmp_path, json.as_bytes()).map_err(|e| format!("写入临时文件失败: {e}"))?;

    // On Windows, fs::rename fails if target exists in some older environments or when locked briefly by sync tools.
    if fs::rename(&tmp_path, path).is_err() {
        // Fallback: replace directly with short retry for cloud sync lock contention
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
