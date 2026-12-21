// Display names for exchange item ids (metadata paths).
import bundled from "./data/items.json";

type NameMap = Record<string, [string, string]>; // meta -> [name, item class]

let names: NameMap = bundled as unknown as NameMap;

export const ITEM_SOURCE = "https://repoe-fork.github.io/poe2/base_items.min.json";
const KEEP = /Stackable|SoulCore|Omen|MapFragment|Breachstone|Logbook|PinnacleKey|AtlasCurrency|VaultKey|Support Skill Gem/;

export const BASES = {
  divine: "Metadata/Items/Currency/CurrencyModValues",
  exalted: "Metadata/Items/Currency/CurrencyAddModToRare",
  chaos: "Metadata/Items/Currency/CurrencyRerollRare",
} as const;
export type BaseKey = keyof typeof BASES;
export const BASE_LABEL: Record<BaseKey, string> = { divine: "div", exalted: "ex", chaos: "c" };

/** Swaps in a newer name map saved in settings, if any. */
export function loadStoredNames(json: string | undefined) {
  if (!json) return;
  try {
    names = { ...names, ...(JSON.parse(json) as NameMap) };
  } catch {
    // Keep the bundled map if the stored one is corrupt.
  }
}

/** Downloads the latest community game-data export and returns a slim map to store. */
export async function downloadNames(): Promise<{ json: string; count: number }> {
  const res = await fetch(ITEM_SOURCE);
  if (!res.ok) throw new Error(`${ITEM_SOURCE} returned ${res.status}`);
  const all = (await res.json()) as Record<string, { name?: string; item_class?: string }>;
  const out: NameMap = {};
  for (const [id, item] of Object.entries(all)) {
    if (item.name && KEEP.test(item.item_class ?? "")) out[id] = [item.name, item.item_class!];
  }
  names = { ...names, ...out };
  return { json: JSON.stringify(out), count: Object.keys(out).length };
}

/** Readable name, falling back to a prettified metadata path for unknown ids. */
export function nameOf(meta: string | undefined): string {
  if (!meta) return "?";
  const hit = names[meta];
  if (hit) return hit[0];
  const tail = meta.split("/").pop() ?? meta;
  return tail.replace(/([a-z])([A-Z0-9])/g, "$1 $2");
}

export function classOf(meta: string | undefined): string {
  return (meta && names[meta]?.[1]) || "Other";
}

/** All known items, for pickers. */
export function allItems(): { meta: string; name: string }[] {
  return Object.entries(names)
    .map(([meta, [name]]) => ({ meta, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Metadata ids whose display name matches (case-insensitive). Usually one. */
export function metasByName(name: string): string[] {
  const n = name.trim().toLowerCase();
  return Object.entries(names)
    .filter(([, [label]]) => label.toLowerCase() === n)
    .map(([meta]) => meta);
}
