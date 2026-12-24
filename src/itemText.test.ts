import { describe, expect, it } from "vitest";
import { lookupNames, parseItemText } from "./itemText";

const exalt = `Item Class: Stackable Currency
Rarity: Currency
Exalted Orb
--------
Stack Size: 1,234/5,000
--------
Augments a Rare item with a new random modifier
--------
Right click this item then left click a rare item to apply it. Rare items can have up to six random modifiers.
`;

describe("parseItemText", () => {
  it("preserves item boundaries and quantities with CR-only clipboard lines", () => {
    const items = parseItemText((exalt + "\n" + exalt).replace(/\n/g, "\r"));
    expect(items.map((item) => item.qty)).toEqual([1234, 1234]);
  });

  it("reads name and stack size with thousands separators", () => {
    expect(parseItemText(exalt)).toEqual([{ name: "Exalted Orb", qty: 1234, stacked: true }]);
  });

  it("handles CRLF and other separators", () => {
    const t = exalt.replace("1,234/5,000", "12 345/40 000").replace(/\n/g, "\r\n");
    expect(parseItemText(t)).toEqual([{ name: "Exalted Orb", qty: 12345, stacked: true }]);
  });

  it("treats an unstacked item as qty 1", () => {
    const omen = "Item Class: Omen\nRarity: Currency\nOmen of Light\n--------\nWhile this item is active...";
    expect(parseItemText(omen)).toEqual([{ name: "Omen of Light", qty: 1, stacked: false }]);
  });

  it("reads several items pasted together", () => {
    const chaos = exalt.replace("Exalted Orb", "Chaos Orb").replace("1,234", "88");
    expect(parseItemText(exalt + "\n" + chaos).map((s) => s.name)).toEqual(["Exalted Orb", "Chaos Orb"]);
  });

  it("reads the gem level so uncut gems resolve to their exchange name", () => {
    const gem = "Item Class: Uncut Skill Gems\nRarity: Currency\nUncut Skill Gem\n--------\nLevel: 18 (Max)\n--------\nStack Size: 7/20\n--------\nCreates a Skill Gem";
    const [s] = parseItemText(gem);
    expect(s).toEqual({ name: "Uncut Skill Gem", qty: 7, stacked: true, level: 18 });
    expect(lookupNames(s)).toEqual(["Uncut Skill Gem (Level 18)", "Uncut Skill Gem"]);
  });

  it("marks a single gem from the gem tab as unstacked", () => {
    const gem = "Item Class: Uncut Skill Gems\nRarity: Currency\nUncut Skill Gem\n--------\nLevel: 10\n--------\nCreates a Skill Gem";
    expect(parseItemText(gem)).toEqual([{ name: "Uncut Skill Gem", qty: 1, stacked: false, level: 10 }]);
  });

  it("ignores text that isn't item text", () => {
    expect(parseItemText("hello world")).toEqual([]);
    expect(parseItemText("")).toEqual([]);
  });
});
