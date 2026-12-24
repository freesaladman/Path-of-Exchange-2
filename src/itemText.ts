// Parses the text PoE2 puts on the clipboard when you hover an item and press Ctrl+C.
//
//   Item Class: Stackable Currency
//   Rarity: Currency
//   Exalted Orb
//   --------
//   Stack Size: 1,234/5,000
//   --------
//   ...
//
// English client only: the field labels are localized.

export interface CopiedStack {
  name: string;
  qty: number;
  /** False for single items (no "Stack Size" line), e.g. gems in the gem tab, which don't stack. */
  stacked: boolean;
  /** "Level: N" line, present on gems. The exchange lists uncut gems as "Name (Level N)". */
  level?: number;
}

/** Names to look the stack up by, most specific first. */
export function lookupNames(s: CopiedStack): string[] {
  return s.level ? [`${s.name} (Level ${s.level})`, s.name] : [s.name];
}

const SEPARATOR = /^-{4,}$/;

/** Parses one or more copied items. Returns [] if the text isn't PoE item text. */
export function parseItemText(text: string): CopiedStack[] {
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n(?=Item Class:)/);
  const out: CopiedStack[] = [];
  for (const block of blocks) {
    const stack = parseBlock(block);
    if (stack) out.push(stack);
  }
  return out;
}

function parseBlock(block: string): CopiedStack | null {
  const lines = block.split("\n").map((l) => l.trim());
  if (!lines.some((l) => l.startsWith("Item Class:") || l.startsWith("Rarity:"))) return null;

  // Name: the first line of the header section that isn't a "Label: value" field.
  let name: string | undefined;
  for (const l of lines) {
    if (SEPARATOR.test(l)) break;
    if (l && !/^(Item Class|Rarity):/.test(l)) {
      name = l;
      break;
    }
  }
  if (!name) return null;

  const levelLine = lines.find((l) => /^Level:\s*\d/.test(l));
  const level = levelLine ? Number(levelLine.match(/\d+/)![0]) : undefined;
  const withLevel = (qty: number, stacked: boolean): CopiedStack => (level ? { name, qty, stacked, level } : { name, qty, stacked });

  const stackLine = lines.find((l) => l.startsWith("Stack Size:"));
  if (!stackLine) return withLevel(1, false);
  // "Stack Size: 1,234/5,000" (separators vary by locale: , . space or none)
  const current = stackLine.slice("Stack Size:".length).split("/")[0];
  const qty = Number(current.replace(/[^\d]/g, ""));
  return Number.isFinite(qty) && qty > 0 ? withLevel(qty, true) : null;
}
