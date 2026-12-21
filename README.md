# Path of Exchange 2

A small desktop app (Windows and macOS) that tracks the Path of Exile 2 currency exchange. It finds arbitrage loops, flip candidates and price trends, and values your currency.

> This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## What it does

- **Collects** GGG's public hourly currency-exchange history for the leagues you track. It backfills from league start, then picks up each new hour while the app is open, and stores everything in a local SQLite file.
- **Arbitrage.** Finds 3- and 4-hop trade loops that come back ahead after a per-hop fee. Results are ranked by profit times bottleneck volume.
- **Flips.** Finds pairs whose hourly price swings enough to buy low and sell high on the same pair.
- **Trends.** Ranks the biggest movers in the window, with a value chart per item.
- **Portfolio.** You enter your holdings by hand (PoE2 has no stash API). It shows their value and history, and the best route to convert each one into Divine, Exalted or Chaos.
- **In-app alerts** when a loop or flip crosses your thresholds.

The window can be 1h, 6h, 24h, 7d, 30d or the whole league. Values can be shown in Divine, Exalted or Chaos.

## Data notes

- The data is hourly, with a ~5 minute delay, and there's nothing for the current hour. "Live" here means "as of the last full hour".
- Prices are the **VWAP** for each hour (volume of B / volume of A). GGG's `lowest_ratio`/`highest_ratio` are single extreme fills, often fat-finger outliers, so the app ignores them.
- Hourly bars are kept for 14 days, then rolled into daily bars. One league is roughly 3 MB/day of hourly data.
- The app never trades for you. Automating the game breaks GGG's rules, so every result is a lead for you to check and place by hand.

## Running

Prerequisites: Node 20+, Rust (stable), and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS.

```sh
npm install
npm run tauri dev       # run
npm run tauri build     # installer + standalone binary in src-tauri/target/release
npm test                # analytics tests
cargo test --manifest-path src-tauri/Cargo.toml
```

**Where the data lives.** The DB file `path-of-exchange-2.sqlite` sits next to the executable (next to the `.app` on macOS), so the app is portable. If that folder isn't writable (Program Files, or a quarantined `.app`), it falls back to the OS app-data folder. You can set `POEX_DB=/path/to/file.sqlite` to override both. Settings and holdings live in the same file.

Item names come from the community game-data export ([repoe-fork](https://repoe-fork.github.io/poe2/)). A snapshot ships in `src/data/items.json`. To update it, use **Settings → Refresh item names**, or run `npm run gen:items`.
