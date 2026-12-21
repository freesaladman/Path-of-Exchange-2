// Builds src/data/items.json: a slim id -> [name, class] map for tradeable exchange items,
// from the community PoE2 game-data export. Run: npm run gen:items
import { writeFileSync } from "node:fs";

const SRC = "https://repoe-fork.github.io/poe2/base_items.min.json";
const KEEP = /Stackable|SoulCore|Omen|MapFragment|Breachstone|Logbook|PinnacleKey|AtlasCurrency|VaultKey|Support Skill Gem/;

const res = await fetch(SRC);
if (!res.ok) throw new Error(`${SRC} -> ${res.status}`);
const all = await res.json();
const out = {};
for (const [id, item] of Object.entries(all)) {
  if (item.name && KEEP.test(item.item_class ?? "")) out[id] = [item.name, item.item_class];
}
writeFileSync(new URL("../src/data/items.json", import.meta.url), JSON.stringify(out));
console.log(`wrote ${Object.keys(out).length} items`);
