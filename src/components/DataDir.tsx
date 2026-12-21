import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { api, type Status } from "../api";

async function pickFolder(): Promise<string | null> {
  const dir = await open({ directory: true, multiple: false, title: "Where should Path of Exchange 2 keep its data?" });
  return typeof dir === "string" ? dir : null;
}

/** First-launch prompt: choose where the database lives. Remembered for future installs. */
export function DataDirSetup({ status, onDone }: { status: Status; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const use = async (dir: string | null) => {
    if (!dir) return;
    setBusy(true);
    try {
      await api.setDataDir(dir);
      onDone();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-back">
      <div className="modal">
        <h3>Where should the app keep its data?</h3>
        <p>
          Price history, your holdings and settings live in one database file (roughly 3 MB per tracked day). Pick a folder with some room. The app
          remembers it, including after updates and reinstalls, and you can move it later in Settings.
        </p>
        <p className="muted small">Default: {status.dataDir}</p>
        {error && <p className="bad">{error}</p>}
        <div className="row">
          <button disabled={busy} onClick={() => use(status.dataDir)}>
            Use the default
          </button>
          <button disabled={busy} onClick={async () => use(await pickFolder())}>
            Choose a folder…
          </button>
        </div>
      </div>
    </div>
  );
}

/** Settings row: current folder and a button to move it. */
export function DataDirSetting({ status, onChange }: { status: Status; onChange: () => void }) {
  const [msg, setMsg] = useState("");
  const move = async () => {
    const dir = await pickFolder();
    if (!dir) return;
    setMsg("Moving…");
    try {
      setMsg(await api.setDataDir(dir));
      onChange();
    } catch (e) {
      setMsg(`Failed: ${e}`);
    }
  };
  return (
    <div className="field">
      <span>Data folder</span>
      <code className="small">{status.dataDir}</code>
      {status.dbFromEnv ? (
        <small>Fixed by the POEX_DB environment variable.</small>
      ) : (
        <div className="row">
          <button onClick={move}>Move…</button>
          <span className="muted small">{msg}</span>
        </div>
      )}
    </div>
  );
}
