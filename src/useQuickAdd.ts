// Sets holdings from copied item text, whether pasted or picked up by the clipboard watcher.
import { useState } from "react";
import type { ItemId } from "./analytics/market";
import type { holdingEdits } from "./holdingEdits";
import { lookupNames, type CopiedStack } from "./itemText";
import { metasByName } from "./names";

export function useQuickAdd(editHoldings: ReturnType<typeof holdingEdits> | undefined, idOf: ((meta: string) => ItemId | undefined) | undefined) {
  const [lastPaste, setLastPaste] = useState("");
  const [pasteError, setPasteError] = useState("");
  const [undo, setUndo] = useState<Record<string, number> | null>(null);

  const reportError = (error: unknown) => {
    setUndo(null);
    setPasteError(`Couldn't save all changes: ${String(error)}`);
  };

  const importStacks = (stacks: CopiedStack[]) => {
    if (!editHoldings) return;
    void editHoldings(async (next, set) => {
      const before: Record<string, number> = {};
      const done: string[] = [];
      const unknown: string[] = [];
      for (const stack of stacks) {
        const name = lookupNames(stack).find((n) => metasByName(n).length) ?? stack.name;
        const metas = metasByName(name);
        // Prefer the id that actually trades, if a name maps to several.
        const meta = metas.find((m) => idOf?.(m) !== undefined) ?? metas[0];
        if (!meta) {
          unknown.push(lookupNames(stack)[0]);
          continue;
        }
        if (!(meta in before)) before[meta] = next[meta] ?? 0;
        const qty = stack.stacked ? stack.qty : (next[meta] ?? 0) + 1;
        await set(meta, qty);
        done.push(`${(stack.stacked ? stack.qty : 1).toLocaleString()} ${name}`);
      }
      // An unrecognised copy (a piece of gear) leaves the last add undoable.
      if (done.length) {
        setUndo(before);
        setLastPaste(done.join(", "));
      }
      setPasteError(unknown.length ? `Unknown item: ${unknown.join(", ")}` : "");
    }).catch(reportError);
  };

  const undoPaste = () => {
    if (!undo || !editHoldings) return;
    setUndo(null);
    void editHoldings(async (_, set) => {
      for (const [meta, qty] of Object.entries(undo)) await set(meta, qty);
      setLastPaste("");
      setPasteError("");
    }).catch(reportError);
  };

  return { lastPaste, pasteError, setPasteError, canUndo: !!undo, importStacks, undoPaste, reportError };
}

export type QuickAdd = ReturnType<typeof useQuickAdd>;
