# Path of Exchange 2: plan

A small desktop app for Windows and Mac. It pulls PoE2 currency exchange history from GGG's public API, stores it locally, and ranks trades you could make by hand.

## Facts that shape it

- **Source.** `GET https://web.poecdn.com/api/currency-exchange/poe2/<hour_ts>` is public and needs no auth. It's served from a CDN cache and is ~215 KB gzipped per hour.
  - Each call is one hour per market pair and league: `volume_traded`, `lowest/highest_stock`, `lowest/highest_ratio`.
  - There's no data for the current hour, plus a ~5 min delay. "Real time" here means hourly.
  - `next_change_id == id` means we're caught up; wait for the next hour.
- **Item ids** are metadata paths (`Metadata/Items/Currency/CurrencyRerollRare` = Chaos Orb). Names and classes come from the community game-data export `repoe-fork.github.io/poe2/base_items.min.json`. It covers 100% of exchange ids. A slim snapshot ships with the app and can be refreshed in app.
- **No account link.** GGG OAuth registration is closed, and PoE2 has no stash API. Holdings are entered by hand.
- **No automated trading.** It breaks GGG's automation rules and gets accounts banned. The app only suggests trades.
- **Attribution.** The required GGG disclaimer is shown in the UI footer.

## Decisions

| Topic | Choice |
|---|---|
| Shell | Tauri 2 (Rust) + React/TS (Vite) |
| Rust side | HTTP fetch, SQLite (rusqlite, bundled), backfill/poll loop, rollups |
| TS side | All analytics, as pure functions with vitest tests |
| DB location | Portable: beside the executable (beside the `.app` on Mac). Falls back to OS app-data if that isn't writable. |
| Scope | Only tracked league(s), only markets with volume > 0 |
| Retention | Hourly for 14 days, then rolled into daily rows kept forever (~40 MB hot + ~15 MB per league) |
| Collection | Only while the app is open. Backfill is newest-first, so the app is useful right away. Gaps self-heal on launch. |
| Base unit | Divine by default, switchable to Exalted or Chaos |
| Costs | Configurable % slippage per trade hop. Gold is shown separately: a fixed fee per unit received, bundled in `src/data/gold.json` |
| Alerts | In-app only, no OS notifications |

## Rates

For a pair (A, B) in one hour, each ratio dict `{A: x, B: y}` gives a rate of `y/x` B per A. `lo`/`hi` are the min/max of the two ratio dicts. `mid = sqrt(lo*hi)`. Window aggregates are volume-weighted.

## Analytics (TS, `src/analytics`)

- **valuation**: every item's value in the base unit: the median of what all its markets say, weighted by hours and units traded. Exalted and Chaos use their direct price against Divine.
- **arbitrage**: cycles of 3 to 4 hops through liquid edges, where `prod(mid) * (1-fee)^hops > 1`. Each one shows its profit after slippage and its gold cost; a filter keeps only loops that survive a bad case. Loops and buy or sell orders that beat market by more than a set % are flagged as suspect.
- **flips (spread)**: per pair, the typical swing around its median price, how often it crosses that median, and liquidity in the base unit.
- **trends**: per-item value series in the base unit, with % change, slope and volatility over the window.
- **portfolio**: holdings x value and the history of total value.

## Windows

The window can be 1h, 6h, 24h or 7d. Hourly rows cover up to 14 days (also the default backfill) and daily rows cover anything older.
