// Builds src/data/gold.json: item id -> gold fee per unit received on the Currency Exchange,
// from the poe2db listing. Run: npm run gen:gold (or pass a saved copy of the page).
import { readFileSync, writeFileSync } from "node:fs";

const SRC = "https://poe2db.tw/us/Currency_Exchange";
const file = process.argv[2];
let html;
if (file) html = readFileSync(file, "utf8");
else {
  const res = await fetch(SRC);
  if (!res.ok) throw new Error(`${SRC} -> ${res.status}`);
  html = await res.text();
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) =>
    e[0] === "#" ? String.fromCodePoint(Number("0" + e.slice(1))) : ENTITIES[e] ?? all,
  );
const fees = new Map(
  [...html.matchAll(/<a [^>]*>([^<]+)<\/a><span>([\d,]+)<\/span>/g)].map(([, name, fee]) => [unescape(name), Number(fee.replace(/,/g, ""))]),
);
if (fees.size < 500) throw new Error(`only ${fees.size} fees parsed; did the page layout change?`);
if (!fees.get("Divine Orb")) throw new Error("no Divine Orb fee found");

// One name can belong to several ids.
const items = JSON.parse(readFileSync(new URL("../src/data/items.json", import.meta.url), "utf8"));
const out = {};
for (const [id, [name]] of Object.entries(items)) if (fees.has(name)) out[id] = fees.get(name);
writeFileSync(new URL("../src/data/gold.json", import.meta.url), JSON.stringify(out));
const known = new Set(Object.values(items).map(([name]) => name));
const unmatched = [...fees.keys()].filter((name) => !known.has(name));
if (unmatched.length) console.warn(`no item id for: ${unmatched.join(", ")}`);
console.log(`wrote ${Object.keys(out).length} fees from ${fees.size} names`);
