# Path of Exchange 2

A Tauri 2 desktop app (Windows and macOS) that collects the Path of Exile 2 currency exchange's hourly history into local SQLite and ranks trades to make by hand: arbitrage loops, flips, buy and sell routes, trends and portfolio value.

## Where things live

- `src/analytics/`: all analysis, as pure functions with vitest tests beside them
- `src/components/`: React views; `src/App.tsx` is the shell and alerts
- `src/useMarket.ts`: loads a window and runs the analyses; `src/settings.ts`: saved settings
- `src/data/`: bundled item names (`items.json`) and gold fees (`gold.json`)
- `src-tauri/src/`: Rust side (fetch, SQLite, backfill, rollups)
- `scripts/`: data generators and installers

## Commands

```sh
npm run tauri dev                                  # run the app
npm test                                           # analytics tests
cargo test --manifest-path src-tauri/Cargo.toml    # Rust tests
npm run build                                      # type check and frontend build
```

To run against a copy of the data, set `POEX_DB` to the copied database file.

## After a game patch

1. `npm run gen:items`, **then** `npm run gen:gold` (gold matches on item names).
2. Check the printed counts and any "no item id" warning.
3. Spot-check a few fees in game or on [poe2db](https://poe2db.tw/us/Currency_Exchange).
4. Commit both JSON files and release.

## Rules

- Gold is charged per unit received, on every hop. Unknown fees show "?".
- Slippage and gold are separate: slippage is a % haircut on rates, gold is a fee.
- Never automate trading in the game.
- Changing the database tables, or what a stored value means, needs a `DB_FORMAT` bump in `src-tauri/src/db.rs`.
- This repo is public: no personal details or local paths.

## Releasing

Follow the steps under "Releasing" in [README.md](README.md).
