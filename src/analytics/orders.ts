export const MAX_ROUNDING_LOSS = 0.01;
const floor = (n: number) => Math.floor(n + 1e-9);
const ceil = (n: number) => Math.ceil(n - 1e-9);

export function amountsFor(rates: number[], spend: number): number[] {
  const amounts = [Math.floor(spend)];
  for (const rate of rates) amounts.push(floor(amounts[amounts.length - 1] * rate));
  return amounts;
}

// Walk backwards, rounding up at each hop to fund the next whole order.
export function requiredSpend(rates: number[], units: number): number {
  return rates.reduceRight((n, rate) => ceil(n / rate), units);
}

function minimumOrder(rates: number[], cap: number, roundTrip: boolean, maxLoss = MAX_ROUNDING_LOSS) {
  const rate = rates.reduce((n, r) => n * r, 1);
  if (!(rate > (roundTrip ? 1 : 0)) || !Number.isFinite(rate) || rates.some((r) => !(r > 0))) return null;
  let spend = Math.max(roundTrip ? ceil(1 / (rate - 1)) : 1, requiredSpend(rates, 1));
  while (spend <= cap && Number.isSafeInteger(spend)) {
    const amounts = amountsFor(rates, spend);
    const end = amounts[amounts.length - 1];
    const required = Math.max(roundTrip ? spend + 1 : 1, ceil(spend * rate * (1 - maxLoss)));
    if (end >= required) return { amounts, spend, end };
    // The required return only grows. Skip spends that cannot reach it.
    spend = Math.max(spend + 1, requiredSpend(rates, required));
  }
  return null;
}

export function minimumRoundTrip(rates: number[], cap: number, value: number) {
  const order = minimumOrder(rates, cap, true);
  if (!order) return null;
  const { spend, end } = order;
  const orders = Math.floor(cap / spend);
  return { ...order, orders, net: (end - spend) / spend, gainDiv: orders * (end - spend) * value };
}

export function minimumPurchase(rates: number[], maxLoss?: number) {
  return minimumOrder(rates, Infinity, false, maxLoss);
}

// Largest efficient purchase within both limits. Leave unused input in the stash.
export function wholePurchase(rates: number[], held: number, want = Infinity, maxLoss = MAX_ROUNDING_LOSS) {
  const rate = rates.reduce((n, r) => n * r, 1);
  if (!(rate > 0) || rates.some((r) => !(r > 0))) return null;
  const minRate = rate * (1 - maxLoss);
  let cap = Math.min(Math.floor(held), floor(want / minRate));
  while (cap > 0 && Number.isSafeInteger(cap)) {
    const outputs = amountsFor(rates, cap);
    const units = Math.min(want, outputs[outputs.length - 1]);
    if (units < 1) return null;
    const amounts = [units];
    for (let i = rates.length - 1; i >= 0; i--) amounts.unshift(ceil(amounts[0] / rates[i]));
    const spend = amounts[0];
    if (spend <= cap && units >= ceil(spend * minRate)) return { spend, units, amounts };
    // Even the current output cannot justify a larger spend.
    cap = Math.min(cap - 1, floor(units / minRate));
  }
  return null;
}
