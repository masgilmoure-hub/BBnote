import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Download,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  isTauriEnv,
  openExternalUrl,
  pickBackupExportPath,
  pickBackupImportPath,
  pickDataDirectory,
} from "../api/bridge";
import type { AppSettings, FontSizeOption } from "../types/bbnote";
import {
  checkAppUpdate,
  formatUpdateError,
  getCurrentAppVersion,
  installAppUpdate,
  RELEASES_PAGE_URL,
  type AppUpdateHandle,
} from "../utils/updater";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  dataDir: string;
  isCustomDataDir: boolean;
  autostartEnabled: boolean;
  notesVisible: boolean;
  weatherVisible: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>, debounceMs?: number) => void;
  onUpdateAutostart: (enabled: boolean) => Promise<void>;
  onToggleNotesVisible: (visible: boolean) => Promise<void>;
  onToggleWeatherVisible: (visible: boolean) => Promise<void>;
  onChangeDataDir: (dir: string | null) => Promise<void>;
  onExportBackup: (path: string) => Promise<void>;
  onImportBackup: (path: string) => Promise<void>;
  onResetPositions: () => Promise<void>;
  onReplayTour?: () => void;
}

export function SettingsDialog({
  open,
  onClose,
  settings,
  dataDir,
  isCustomDataDir,
  autostartEnabled,
  notesVisible,
  weatherVisible,
  onUpdateSettings,
  onUpdateAutostart,
  onToggleNotesVisible,
  onToggleWeatherVisible,
  onChangeDataDir,
  onExportBackup,
  onImportBackup,
  onResetPositions,
  onReplayTour,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // Auto-updater state
  const [appVersion, setAppVersion] = useState<string>("0.3.2");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateHandle | null>(null);
  const [updateHint, setUpdateHint] = useState<string>("");
  const [updateError, setUpdateError] = useState<string>("");
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [installPhase, setInstallPhase] = useState<"downloading" | "installing">("downloading");

  useEffect(() => {
    void getCurrentAppVersion().then(setAppVersion);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setStatusMsg("");
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss only when native closedBy is unavailable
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
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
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

  const handlePickDir = async () => {
    try {
      setBusy(true);
      const selected = await pickDataDirectory();
      if (!selected) return;
      await onChangeDataDir(selected);
      setStatusMsg("数据目录已切换并生效");
    } catch (err) {
      setStatusMsg(`切换失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleResetDir = async () => {
    try {
      setBusy(true);
      await onChangeDataDir(null);
      setStatusMsg("已恢复默认本地数据目录");
    } catch (err) {
      setStatusMsg(`恢复失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    try {
      setBusy(true);
      const path = await pickBackupExportPath();
      if (!path) return;
      await onExportBackup(path);
      setStatusMsg("备份文件已导出");
    } catch (err) {
      setStatusMsg(`导出失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    try {
      setBusy(true);
      const path = await pickBackupImportPath();
      if (!path) return;
      await onImportBackup(path);
      setStatusMsg("备份已恢复（原数据已自动留档快照）");
    } catch (err) {
      setStatusMsg(`导入失败：${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleAutostart = async (checked: boolean) => {
    try {
      await onUpdateAutostart(checked);
      setStatusMsg(checked ? "已开启开机自启" : "已关闭开机自启");
    } catch (err) {
      setStatusMsg(`设置失败：${String(err)}`);
    }
  };

  const handleNotesVisible = async (checked: boolean) => {
    try {
      await onToggleNotesVisible(checked);
      setStatusMsg(checked ? "已打开独立便签窗口" : "已关闭独立便签窗口");
    } catch (err) {
      setStatusMsg(`切换失败：${String(err)}`);
    }
  };

  const handleWeatherVisible = async (checked: boolean) => {
    try {
      await onToggleWeatherVisible(checked);
      setStatusMsg(checked ? "已打开时钟与天气窗口" : "已关闭时钟与天气窗口");
    } catch (err) {
      setStatusMsg(`切换失败：${String(err)}`);
    }
  };

  const handleCheckUpdate = async () => {
    if (!isTauriEnv()) {
      setUpdateError("");
      setUpdateHint("浏览器预览模式不支持自动更新，请在实际安装包中使用");
      return;
    }
    setCheckingUpdate(true);
    setUpdateError("");
    setUpdateHint("");
    try {
      const update = await checkAppUpdate();
      setAvailableUpdate(update);
      if (!update) {
        setUpdateHint(`已是最新版本（v${appVersion}）`);
      }
    } catch (err) {
      setUpdateError(formatUpdateError(err));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!availableUpdate || installingUpdate) return;
    setInstallingUpdate(true);
    setUpdateError("");
    setDownloadPct(0);
    setInstallPhase("downloading");
    try {
      await installAppUpdate(availableUpdate, (pct, phase) => {
        setDownloadPct(pct);
        setInstallPhase(phase);
      });
    } catch (err) {
      setUpdateError(formatUpdateError(err));
      setInstallingUpdate(false);
    }
  };

  const fontOptions: Array<{ value: FontSizeOption; label: string }> = [
    { value: "sm", label: "紧凑" },
    { value: "md", label: "标准" },
    { value: "lg", label: "偏大" },
  ];

  return (
    <dialog
      ref={dialogRef}
      className="bb-dialog"
      aria-labelledby={titleId}
      onClose={handleCloseEvent}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="dialog-inner scroller">
        <div className="dialog-header">
          <h1 id={titleId} className="dialog-title">
            小冰贴 · 偏好设置
          </h1>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭设置"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={16} />
          </button>
        </div>

        {/* Opacity */}
        <div className="field-group">
          <label className="field-label" htmlFor="bb-opacity-slider">
            <span>背景深浅</span>
            <span>{Math.round(settings.opacity * 100)}%</span>
          </label>
          <input
            id="bb-opacity-slider"
            type="range"
            min={0}
            max={95}
            step={1}
            value={Math.round(settings.opacity * 100)}
            onChange={(e) =>
              onUpdateSettings({ opacity: Number(e.target.value) / 100 }, 80)
            }
          />
          <div className="slider-scale-hints">
            <span>全透明</span>
            <span>半透明</span>
            <span>深色底</span>
          </div>
        </div>

        {/* Font size */}
        <div className="field-group">
          <span className="field-label">字号大小</span>
          <div className="segmented-control">
            {fontOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`seg-btn ${settings.fontSize === opt.value ? "is-active" : ""}`}
                onClick={() => onUpdateSettings({ fontSize: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Ambiance, Window visibility & Autostart */}
        <div className="field-group">
          <label className="toggle-row">
            <span>冬日飘雪氛围</span>
            <input
              type="checkbox"
              checked={settings.snowEffect !== false}
              onChange={(e) => onUpdateSettings({ snowEffect: e.target.checked })}
            />
          </label>
          <label className="toggle-row">
            <span>显示独立便签窗口</span>
            <input
              type="checkbox"
              checked={notesVisible}
              onChange={(e) => handleNotesVisible(e.target.checked)}
            />
          </label>
          <label className="toggle-row">
            <span>显示时钟与天气窗口</span>
            <input
              type="checkbox"
              checked={weatherVisible}
              onChange={(e) => handleWeatherVisible(e.target.checked)}
            />
          </label>
          <label className="toggle-row">
            <span>开机自动启动小冰贴</span>
            <input
              type="checkbox"
              checked={autostartEnabled}
              onChange={(e) => handleAutostart(e.target.checked)}
            />
          </label>
        </div>

        {/* Data directory & sync */}
        <div className="field-group">
          <span className="field-label">
            <span>数据目录（选至 OneDrive / 坚果云即可跨设备同步）</span>
          </span>
          <div className="data-dir-box" title={dataDir}>
            {dataDir || "默认本地目录"}
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={handlePickDir}
            >
              <FolderOpen size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              更改数据目录
            </button>
            {isCustomDataDir && (
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={handleResetDir}
              >
                <RotateCcw size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
                恢复默认
              </button>
            )}
          </div>
        </div>

        {/* Backup & window layout */}
        <div className="field-group">
          <span className="field-label">备份与布局</span>
          <div className="btn-row">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={handleExport}
            >
              <Download size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              导出备份
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={handleImport}
            >
              <Upload size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              导入恢复
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                onResetPositions();
                setStatusMsg("窗口位置已复位");
              }}
            >
              恢复默认位置
            </button>
          </div>
        </div>

        {/* Version & Auto-Update */}
        <div className="field-group">
          <span className="field-label">
            <span>版本与更新（当前 v{appVersion}）</span>
            <button
              type="button"
              className="todo-mini-link"
              onClick={() => void openExternalUrl(RELEASES_PAGE_URL)}
            >
              <ExternalLink size={11} style={{ verticalAlign: "-1px", marginRight: 3 }} />
              发布页
            </button>
          </span>

          {availableUpdate ? (
            <div className="update-card">
              <div className="update-card-top">
                <span className="update-new-badge">发现新版本 v{availableUpdate.version}</span>
                {!installingUpdate && (
                  <button
                    type="button"
                    className="todo-confirm-btn"
                    onClick={() => void handleInstallUpdate()}
                  >
                    <ArrowDownToLine size={12} style={{ marginRight: 4 }} />
                    立即更新
                  </button>
                )}
              </div>
              {availableUpdate.body && (
                <div className="update-notes-text">{availableUpdate.body}</div>
              )}
              {installingUpdate && (
                <div className="update-progress-wrap">
                  <div className="update-progress-track">
                    <div
                      className="update-progress-fill"
                      style={{ width: `${downloadPct ?? 35}%` }}
                    />
                  </div>
                  <span className="update-progress-label">
                    {installPhase === "installing"
                      ? "下载完成，正在安装并重启…"
                      : downloadPct !== null
                        ? `正在下载更新… ${downloadPct}%`
                        : "正在下载更新…"}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="btn-row" style={{ alignItems: "center" }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={checkingUpdate || installingUpdate}
                onClick={() => void handleCheckUpdate()}
              >
                <RefreshCw
                  size={13}
                  className={checkingUpdate ? "is-spinning" : ""}
                  style={{ verticalAlign: "-2px", marginRight: 5 }}
                />
                {checkingUpdate ? "正在检查…" : "检查更新"}
              </button>
              {onReplayTour && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    dialogRef.current?.close();
                    onReplayTour();
                  }}
                >
                  <Sparkles size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
                  重看功能引导
                </button>
              )}
              {updateHint && <span className="update-hint-text">{updateHint}</span>}
            </div>
          )}

          {updateError && (
            <div className="update-error-row">
              <span>{updateError}</span>
              <button
                type="button"
                className="todo-mini-link"
                onClick={() => void openExternalUrl(RELEASES_PAGE_URL)}
              >
                手动下载
              </button>
            </div>
          )}
        </div>

        <div className="dialog-footer">
          <span className="status-toast">{statusMsg}</span>
          <button
            type="button"
            className="btn-primary"
            onClick={() => dialogRef.current?.close()}
          >
            完成
          </button>
        </div>
      </div>
    </dialog>
  );
}
