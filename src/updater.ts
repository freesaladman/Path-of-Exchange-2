// Checks GitHub Releases for a newer version and installs it on request.
import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";

export const appVersion = () => getVersion();

/** The available update, or null if up to date. Throws if the check itself fails. */
export async function findUpdate(): Promise<Update | null> {
  return await check();
}

export async function installAndRestart(update: Update, onProgress?: (pct: number) => void) {
  let total = 0;
  let got = 0;
  await update.downloadAndInstall((e) => {
    if (e.event === "Started") total = e.data.contentLength ?? 0;
    if (e.event === "Progress") {
      got += e.data.chunkLength;
      if (total) onProgress?.(Math.round((got / total) * 100));
    }
  });
  await relaunch();
}
