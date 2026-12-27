# Path of Exchange 2

A small desktop app (Windows and macOS) that tracks the Path of Exile 2 currency exchange. It finds arbitrage loops, flip candidates, the best way to buy or sell an item and price trends, and values your currency. It's for trades you make by hand: it never touches the game.

> This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## What it does

- **Collects** GGG's public hourly currency-exchange history for the leagues you track. It backfills the last 14 days by default (configurable, never before league start), then picks up each new hour while the app is open, and stores everything in a local SQLite file.
- **Overview.** The best loops and flips for what you hold, the most traded items and your biggest movers.
- **Arbitrage.** Finds 3- and 4-hop trade loops that come back ahead after per-hop slippage. Results are sorted by profit. Source and arbitrage flag results too far better than market (30% by default) as suspect.
- **Flips.** Finds pairs whose hourly price swings enough to buy low and sell high on the same pair.
- **Source.** Buy: the cheapest way to get an item with what you hold. Sell: the most valuable way to turn a stack into Divine, Exalted or Chaos, with the gold it costs, plus what a single direct trade into each gives. Paste item text copied in game to fill it in.
- **Gold fees.** Source shows the gold each route costs. Arbitrage and flips show the gold the minimum order costs and the profit per 10k gold, with an optional minimum.
- **Pinned.** Pin a loop, flip or Source route to freeze it as you saw it, then compare it with prices in the current window.
- **Trends.** Ranks the biggest movers among the items you hold, with a value chart per item. Drag the divider to resize the list and chart.
- **Portfolio.** You enter your holdings by hand (PoE2 has no stash API). Paste item text copied in game to add a stack, or turn on auto-add so copying in game is enough. It shows their value and history.
- **In-app alerts** when a loop or flip crosses your thresholds.

The window can be 1h, 6h, 24h or 7d. Each view's thresholds are behind its gear icon. Values are shown in Divine, Exalted and Chaos side by side.

## Data notes

- The data is hourly, with a ~6 minute delay, and there's nothing for the current hour. "Live" here means "as of the last full hour".
- Prices are the **VWAP** for each hour (volume of B / volume of A). GGG's `lowest_ratio`/`highest_ratio` are single extreme fills, often fat-finger outliers, so the app ignores them. A window's price is the median of its hourly prices, and pairs that stray more than 1.5x from the price implied by the rest of the market are left out of loops, flips and routes.
- Hourly bars are kept for 14 days, then rolled into daily bars. One league is roughly 3 MB/day of hourly data.
- The app never trades for you. Automating the game breaks GGG's rules, so every result is a lead for you to check and place by hand.

## Moving data between machines

**Settings → Export** saves everything (price history, holdings, pins and settings) to one file you choose. **Import** on the other machine replaces its data with that file, after backing up what was there to `backups/` in the data folder (the newest 3 are kept; import one to undo). A file from a version with a different data format is refused.

## Running

Prerequisites: Node 20+, Rust (stable), and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS.

```sh
npm install
npm run tauri dev       # run
npm run tauri build     # installer + standalone binary in src-tauri/target/release
npm test                # analytics tests
cargo test --manifest-path src-tauri/Cargo.toml
```

**Where the data lives.** On first launch the app asks which folder to use for its database (`path-of-exchange-2.sqlite`, roughly 3 MB per tracked day). The choice is saved in the OS config folder, outside the app, so updates and reinstalls keep using it. You can move the data later under **Settings → Data folder**; moving copies the database. Setting `POEX_DB=/path/to/file.sqlite` overrides all of this. Settings and holdings live in the same file.

## Installing

**Windows** (PowerShell):

```powershell
irm https://raw.githubusercontent.com/freesaladman/Path-of-Exchange-2/main/scripts/install.ps1 | iex
```

**macOS** (Terminal):

```sh
curl -fsSL https://raw.githubusercontent.com/freesaladman/Path-of-Exchange-2/main/scripts/install.sh | sh
```

The scripts download the latest release, check its SHA-256, install it (silently on Windows, into Applications on macOS, clearing the unsigned-app quarantine) and start it. Run them again to update. To pin a release, set `POEX_VERSION` first (e.g. `$env:POEX_VERSION = "v0.1.0"`).

Or grab the installer for your OS from [Releases](https://github.com/freesaladman/Path-of-Exchange-2/releases):

- **Windows**: `…_x64-setup.exe`. The builds are unsigned, so SmartScreen may say "unknown publisher": click More info → Run anyway.
- **macOS** (Apple Silicon and Intel): `….dmg`, then drag the app into Applications. The first time, right-click the app → Open, or run `xattr -cr "/Applications/Path of Exchange 2.app"`.

Installed copies check for new releases on launch and offer **Update & restart**. You can also check by hand with **Check for updates** at the bottom of the window.

## Releasing

1. Bump `version` in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
2. Merge to `main`, then tag it: `git tag v0.2.0 && git push origin v0.2.0`.
3. The `release` workflow builds Windows and macOS (universal) installers, signs the update bundles, and publishes a GitHub Release with `latest.json`, which is what installed apps update from.

The update-signing key lives at `~/.tauri/poex.key` (never in the repo) and as the `TAURI_SIGNING_PRIVATE_KEY` repo secret. If it's lost, installed copies can't verify new updates, so back it up.

Item names come from the community game-data export ([repoe-fork](https://repoe-fork.github.io/poe2/)). A snapshot ships in `src/data/items.json`. To update it, use **Settings → Refresh item names**, or run `npm run gen:items`. Gold fees per item come from [poe2db](https://poe2db.tw/us/Currency_Exchange) and ship in `src/data/gold.json`; update them with `npm run gen:gold`.

## License

[MIT](LICENSE)
