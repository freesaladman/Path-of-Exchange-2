import { describe, expect, it } from "vitest";
import { parseItemText } from "./itemText";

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
  it("reads name and stack size with thousands separators", () => {
    expect(parseItemText(exalt)).toEqual([{ name: "Exalted Orb", qty: 1234 }]);
  });

  it("handles CRLF and other separators", () => {
    const t = exalt.replace("1,234/5,000", "12 345/40 000").replace(/\n/g, "\r\n");
    expect(parseItemText(t)).toEqual([{ name: "Exalted Orb", qty: 12345 }]);
  });

  it("treats an unstacked item as qty 1", () => {
    const omen = "Item Class: Omen\nRarity: Currency\nOmen of Light\n--------\nWhile this item is active...";
    expect(parseItemText(omen)).toEqual([{ name: "Omen of Light", qty: 1 }]);
  });

  it("reads several items pasted together", () => {
    const chaos = exalt.replace("Exalted Orb", "Chaos Orb").replace("1,234", "88");
    expect(parseItemText(exalt + "\n" + chaos).map((s) => s.name)).toEqual(["Exalted Orb", "Chaos Orb"]);
  });

  it("ignores text that isn't item text", () => {
    expect(parseItemText("hello world")).toEqual([]);
    expect(parseItemText("")).toEqual([]);
  });
});
