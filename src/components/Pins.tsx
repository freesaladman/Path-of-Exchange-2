import { change, reprice, type Pin, type PinKind } from "../analytics/pins";
import { ago, num, orderText, pct, when } from "../format";
import { nameOf } from "../names";
import type { MarketView } from "../useMarket";

const KIND: Record<PinKind, string> = { loop: "Loop", flip: "Flip", buy: "Buy", sell: "Sell" };

interface Props {
  v: MarketView;
  /** Pins for the league on screen. */
  pins: Pin[];
  window: string;
  onRemove: (pin: Pin) => void;
}

export function Pins({ v, pins, window, onRemove }: Props) {
  if (!pins.length)
    return <p className="muted">Nothing pinned in this league yet. Use the pin button on an Arbitrage, Flips or Source row.</p>;

  const rateNow = (from: string, to: string) => {
    const [a, b] = [v.idOf(from), v.idOf(to)];
    return a === undefined ? undefined : v.market.out.get(a)?.find((e) => e.to === b)?.mid;
  };

  return (
    <section>
      <p className="muted small">
        Each pin is frozen as you saw it. "Now" reprices it with <b>{window}</b> prices; change the window at the top to compare against another. Green means better for you than when you pinned it; a flip's hops compare the current price with your limits instead.
      </p>
      <table className="pins">
        <thead>
          <tr>
            <th>Pinned</th>
            <th>Trade as pinned</th>
            <th className="r">Then</th>
            <th className="r">Now ({window})</th>
            <th className="r" title="Gold fee for the pinned order">Gold</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {[...pins].sort((a, b) => b.pinnedAt - a.pinnedAt).map((p) => (
            <Row key={p.id} p={p} now={reprice(p, rateNow)} window={window} onRemove={onRemove} />
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Row({ p, now, window, onRemove }: { p: Pin; now: ReturnType<typeof reprice>; window: string; onRemove: (pin: Pin) => void }) {
  const names = p.path.map((meta) => nameOf(meta));
  const [start, end] = [names[0], names[names.length - 1]];
  const [spend, got] = [p.amounts[0], p.amounts[p.amounts.length - 1]];
  const n = (x: number) => x.toLocaleString();
  const delta = now && change(p, now);
  const tone = (x: number) => (x > 0.0005 ? "good" : x < -0.0005 ? "bad" : "muted");
  // A flip's headline is the return on selling now, so it's coloured by that rather than against the pin.
  const headline = p.kind === "flip" && now ? now.amount / spend - 1 : delta;

  // [headline, detail] for each side of the comparison.
  const then: [string, string] =
    p.kind === "buy" ? [`${n(spend)} ${start}`, `for ${n(got)} ${end}`]
    : p.kind === "sell" ? [`${n(got)} ${end}`, `for ${n(spend)} ${start}`]
    : [pct(got / spend - 1), `${n(got)} ${start}`];
  const today: [string, string] | null =
    now === null ? null
    : p.kind === "buy" ? [`${n(now.amount)} ${start}`, `for ${n(got)} ${end}`]
    : p.kind === "sell" ? [`${n(now.amount)} ${end}`, `for ${n(spend)} ${start}`]
    : [pct(now.amount / spend - 1), `${n(now.amount)} ${start}`];

  return (
    <tr>
      <td className="small nowrap">
        <span className="muted">{KIND[p.kind]}</span> · {ago(p.pinnedAt / 1000)}
        <div className="muted">{when(p.pinnedAt / 1000)}</div>
        <div className="muted">{p.window} prices</div>
      </td>
      <td>
        <div>{orderText(p.path.map((_, i) => i), p.amounts, (i) => names[i])}</div>
        <div className="hops">
          {p.rates.map((rate, i) => {
            // Positive: this hop now gets you more than when pinned.
            const moved = now && now.rates[i] / rate - 1;
            // Both prices are read the same way round, chosen by the pinned one.
            const flipped = rate < 1;
            const price = (r: number) => num(flipped ? 1 / r : r);
            const [one, unit] = flipped ? [names[i + 1], names[i]] : [names[i], names[i + 1]];
            return (
              <span key={i}>
                {p.kind === "flip" && (i === 0 ? "buy limit " : "sell limit ")}1 {one} = {price(rate)}
                {now && <> → {price(now.rates[i])}</>} {unit}
                {now && <> <span className={tone(moved!)}>{pct(moved!)}</span></>}
              </span>
            );
          })}
        </div>
      </td>
      <td className="r">
        {then[0]}
        <div className="muted small">{then[1]}</div>
      </td>
      <td className="r">
        {today === null ? (
          <span className="muted" title={`A hop of this trade has no price in the ${window} window`}>no data</span>
        ) : (
          <>
            <span className={tone(headline!)}>{today[0]}</span>
            <div className="muted small">{today[1]}</div>
            {p.kind === "flip" ? (
              <div className="muted small">if you sold the buy now</div>
            ) : (
              <div className={`small ${tone(delta!)}`}>{pct(delta!)} vs pin</div>
            )}
          </>
        )}
      </td>
      <td className="r">{p.gold === null ? "?" : n(p.gold)}</td>
      <td className="r">
        <button className="pin" title="Remove this pin" aria-label="Remove this pin" onClick={() => onRemove(p)}>×</button>
      </td>
    </tr>
  );
}
