// Typed wrappers around the Tauri backend commands.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { PairRow } from "./analytics/market";

export interface SyncStatus {
  phase: string;
  done: number;
  total: number;
  latestTs: number | null;
  error: string | null;
}

export interface LeagueInfo {
  name: string;
  tracked: boolean;
  firstTs: number | null;
  markets: number;
  hoursFetched: number;
  lastTs: number | null;
}

export interface Status {
  dbPath: string;
  dataDir: string;
  /** No data folder chosen yet (first launch). */
  needsSetup: boolean;
  clipboardWatchSupported: boolean;
  /** POEX_DB is set, so the folder can't be changed in the app. */
  dbFromEnv: boolean;
  sync: SyncStatus;
  leagues: LeagueInfo[];
}

export interface ExportInfo {
  appVersion: string;
  exportedAt: number;
}

export interface StorageUsage {
  databaseBytes: number;
  backupBytes: number;
  backupCount: number;
  backupDir: string;
  backupsKept: number;
}

export interface WindowData {
  items: Record<string, string>; // id -> metadata path
  rows: PairRow[];
}

/** [bucketTs, a, b, volA, volB, lo, hi, vwap] */
export type SeriesRow = [number, number, number, number, number, number, number, number];

export const api = {
  status: () => invoke<Status>("status"),
  setTracked: (league: string, tracked: boolean) => invoke<void>("set_tracked", { league, tracked }),
  syncNow: () => invoke<void>("sync_now"),
  window: (league: string, from: number, to: number) => invoke<WindowData>("window", { league, from, to }),
  series: (league: string, from: number, to: number, bucket: number, pairs: [number, number][]) =>
    invoke<SeriesRow[]>("series", { league, from, to, bucket, pairs }),
  settings: () => invoke<Record<string, string>>("settings"),
  setSetting: (key: string, value: string) => invoke<void>("set_setting", { key, value }),
  holdings: () => invoke<Record<string, number>>("holdings"),
  setHolding: (meta: string, qty: number) => invoke<void>("set_holding", { meta, qty }),
  setDataDir: (dir: string) => invoke<string>("set_data_dir", { dir }),
  exportDb: (dest: string) => invoke<void>("export_db", { dest }),
  inspectImport: (path: string) => invoke<ExportInfo>("inspect_import", { path }),
  importDb: (path: string) => invoke<void>("import_db", { path }),
  storageUsage: () => invoke<StorageUsage>("storage_usage"),
  setClipboardWatch: (on: boolean) => invoke<void>("set_clipboard_watch", { on }),
  onItemCopied: (cb: (text: string) => void) => listen<string>("game-item-copied", (e) => cb(e.payload)),
  onSync: (cb: (s: SyncStatus) => void) => listen<SyncStatus>("sync-status", (e) => cb(e.payload)),
};
