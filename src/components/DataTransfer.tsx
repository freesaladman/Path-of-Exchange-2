import { open, save } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { api, type ExportInfo, type Status, type StorageUsage } from "../api";
import { bytes, when } from "../format";

const FILTERS = [{ name: "Path of Exchange 2 data", extensions: ["sqlite"] }];

/** Settings row: export or import the whole database, and how much disk it takes. */
export function DataTransfer({ status }: { status: Status }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [pending, setPending] = useState<{ path: string; info: ExportInfo } | null>(null);

  // The database grows as hours land, so measure again whenever the sync moves on.
  useEffect(() => {
    api.storageUsage().then(setUsage);
  }, [status.leagues]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setMsg(`Failed: ${e}`);
    } finally {
      setBusy(false);
    }
  };

  const exportData = () =>
    run(async () => {
      const day = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
      const dest = await save({ title: "Export your data", defaultPath: `path-of-exchange-2-${day}.sqlite`, filters: FILTERS });
      if (!dest) return;
      setMsg("Exporting…");
      await api.exportDb(dest);
      setMsg(`Exported to ${dest}`);
    });

  const chooseImport = () =>
    run(async () => {
      const path = await open({ title: "Import data", multiple: false, directory: false, filters: FILTERS });
      if (typeof path !== "string") return;
      setMsg("");
      setPending({ path, info: await api.inspectImport(path) });
    });

  const confirmImport = () =>
    run(async () => {
      try {
        await api.importDb(pending!.path);
        window.location.reload();
      } catch (e) {
        setPending(null);
        throw e;
      }
    });

  return (
    <div className="field">
      <span>Move data between machines</span>
      <div className="row">
        <button disabled={busy} onClick={exportData}>
          Export…
        </button>
        <button disabled={busy} onClick={chooseImport}>
          Import…
        </button>
        <span className="muted small">{msg}</span>
      </div>
      <small>Export saves all your data to one file. Import replaces all the data on this machine with such a file.</small>

      {usage && (
        <div className="usage">
          <span>Disk space used</span>
          <span>
            Database: <b>{bytes(usage.databaseBytes)}</b>
          </span>
          <span>
            Backups: <b>{bytes(usage.backupBytes)}</b> ({usage.backupCount} of {usage.backupsKept})
          </span>
          <span>
            Total: <b>{bytes(usage.databaseBytes + usage.backupBytes)}</b>
          </span>
          <small>
            A backup is made before every import, and only the newest {usage.backupsKept} are kept. To undo an import, import a backup. You can delete them from{" "}
            <code>{usage.backupDir}</code>
          </small>
        </div>
      )}

      {pending && (
        <div className="modal-back">
          <div className="modal">
            <h3>Replace the data on this machine?</h3>
            <p>
              <code>{pending.path}</code>
              <br />
              <span className="muted small">
                Exported {when(pending.info.exportedAt)} by version {pending.info.appVersion}
              </span>
            </p>
            <p>This will:</p>
            <ul>
              <li>Back up your current data{usage ? ` (${bytes(usage.databaseBytes)})` : ""} to the backups folder</li>
              {usage && usage.backupCount >= usage.backupsKept && <li>Delete your oldest backup</li>}
              <li>Replace all price history, holdings, pins and settings with the file's</li>
              <li>Reload the app. Your data folder stays where it is.</li>
            </ul>
            <div className="row">
              <button disabled={busy} onClick={confirmImport}>
                {busy ? "Importing…" : "Replace my data"}
              </button>
              <button disabled={busy} onClick={() => setPending(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
