type Holdings = Record<string, number>;
type Edit = (current: Readonly<Holdings>, set: (meta: string, qty: number) => Promise<void>) => Promise<void>;

// Serialize whole pastes with manual edits and undo, even across Portfolio remounts.
export function holdingEdits(initial: Holdings, write: (meta: string, qty: number) => Promise<void>, publish: (h: Holdings) => void) {
  const current = { ...initial };
  let tail = Promise.resolve();
  return (edit: Edit) => {
    const result = tail.then(async () => {
      let changed = false;
      try {
        await edit(current, async (meta, qty) => {
          await write(meta, qty);
          if (qty > 0) current[meta] = qty;
          else delete current[meta];
          changed = true;
        });
      } finally {
        // A later write in a multi-item paste can fail after earlier ones succeeded.
        if (changed) publish({ ...current });
      }
    });
    tail = result.catch(() => {});
    return result;
  };
}
