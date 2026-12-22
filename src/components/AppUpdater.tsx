import { useEffect, useState } from "react";
import { appVersion, findUpdate, installAndRestart } from "../updater";

/** Version number and a manual update check, for the footer. */
export function AppUpdater() {
  const [version, setVersion] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    appVersion().then(setVersion);
  }, []);
  const check = async () => {
    setMsg("Checking…");
    try {
      const u = await findUpdate();
      if (!u) return setMsg("You're on the latest version.");
      setMsg(`Installing ${u.version}…`);
      await installAndRestart(u, (p) => setMsg(`Downloading ${u.version}… ${p}%`));
    } catch (e) {
      setMsg(`Couldn't check: ${e}`);
    }
  };
  return (
    <span className="updater">
      {msg && <span>{msg}</span>}
      <span>v{version}</span>
      <button className="link" onClick={check}>
        Check for updates
      </button>
    </span>
  );
}
