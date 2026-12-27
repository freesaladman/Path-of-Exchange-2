// Gold the exchange charges per unit received, by item id. Regenerate with npm run gen:gold.
import fees from "./data/gold.json";

export const goldFee = (meta: string | undefined): number | null => (meta ? (fees as Record<string, number>)[meta] : undefined) ?? null;
