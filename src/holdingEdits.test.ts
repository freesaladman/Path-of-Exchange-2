import { expect, it } from "vitest";
import { holdingEdits } from "./holdingEdits";

it("counts rapid gem pastes before React has rendered the first update", async () => {
  const snapshots: Record<string, number>[] = [];
  const edit = holdingEdits({ gem: 3 }, async () => {}, (h) => snapshots.push(h));
  const paste = () => edit((current, set) => set("gem", current.gem + 1));
  await Promise.all([paste(), paste()]);
  expect(snapshots).toEqual([{ gem: 4 }, { gem: 5 }]);
});

it("keeps successful writes and accepts the next paste after a failed save", async () => {
  const snapshots: Record<string, number>[] = [];
  const edit = holdingEdits({}, async (meta) => {
    if (meta === "bad") throw new Error("save failed");
  }, (h) => snapshots.push(h));
  await expect(edit(async (_, set) => {
    await set("gem", 1);
    await set("bad", 2);
  })).rejects.toThrow("save failed");
  await edit((current, set) => set("gem", current.gem + 1));
  expect(snapshots).toEqual([{ gem: 1 }, { gem: 2 }]);
});
