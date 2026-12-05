import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { isTauriEnv } from "../api/bridge";

export const RELEASES_PAGE_URL =
  "https://github.com/masgilmoure-hub/BBnote/releases/latest";

export type AppUpdateHandle = Update;

export async function getCurrentAppVersion(): Promise<string> {
  if (!isTauriEnv()) return "0.3.2";
  try {
    return await getVersion();
  } catch {
    return "0.3.2";
  }
}

export async function checkAppUpdate(): Promise<AppUpdateHandle | null> {
  if (!isTauriEnv()) return null;
  const update = await check({ timeout: 12_000 });
  return update ?? null;
}

export async function installAppUpdate(
  update: AppUpdateHandle,
  onProgress?: (percent: number | null, phase: "downloading" | "installing") => void
): Promise<void> {
  let contentLength = 0;
  let downloaded = 0;
  onProgress?.(0, "downloading");

  await update.downloadAndInstall((event) => {
    switch (event.event) {
      case "Started":
        contentLength = event.data.contentLength ?? 0;
        downloaded = 0;
        onProgress?.(contentLength > 0 ? 0 : null, "downloading");
        break;
      case "Progress":
        downloaded += event.data.chunkLength;
        if (contentLength > 0) {
          const pct = Math.min(99, Math.round((downloaded / contentLength) * 100));
          onProgress?.(pct, "downloading");
        } else {
          onProgress?.(null, "downloading");
        }
        break;
      case "Finished":
        onProgress?.(100, "installing");
        break;
    }
  });

  onProgress?.(100, "installing");
  await relaunch();
}

export function formatUpdateError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "");
  const lower = raw.toLowerCase();
  if (
    lower.includes("404") ||
    lower.includes("not found") ||
    lower.includes("could not fetch a valid release json")
  ) {
    return "暂未检测到线上发布版本（请确认仓库已公开且已发布 Release）";
  }
  if (
    lower.includes("timeout") ||
    lower.includes("network") ||
    lower.includes("connect") ||
    lower.includes("dns") ||
    lower.includes("error sending request")
  ) {
    return "暂时连不上 GitHub 更新服务器，可稍后重试或点击手动下载";
  }
  if (lower.includes("signature")) {
    return "安装包签名校验未通过，已中止更新以保障安全";
  }
  return raw ? `检查更新失败：${raw}` : "检查更新失败，请稍后重试";
}
