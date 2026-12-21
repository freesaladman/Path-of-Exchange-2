//! Client for GGG's public currency exchange history (PoE2 realm).
//! Docs: https://www.pathofexile.com/developer/docs/reference#currencyexchange

use std::collections::HashMap;
use std::time::Duration;

use anyhow::{bail, Result};
use serde::Deserialize;

use crate::db::Bar;

const BASE: &str = "https://web.poecdn.com/api/currency-exchange/poe2";
const USER_AGENT: &str = concat!(
    "Path-of-Exchange-2/",
    env!("CARGO_PKG_VERSION"),
    " (contact: https://github.com/freesaladman/Path-of-Exchange-2)"
);
/// First hour the PoE2 stream has (Early Access launch).
pub const STREAM_START: i64 = 1_733_515_200;

#[derive(Deserialize)]
pub struct HourDigest {
    #[allow(dead_code)]
    pub next_change_id: i64,
    #[serde(default)]
    pub markets: Vec<Market>,
}

#[derive(Deserialize)]
pub struct Market {
    pub league: String,
    pub market_pair: [String; 2],
    pub volume_traded: HashMap<String, i64>,
    pub highest_stock: HashMap<String, i64>,
}

impl Market {
    /// Converts to an hourly bar with rates as "pair[1] per pair[0]", priced by VWAP.
    /// None when either side has no volume.
    pub fn to_bar(&self) -> Option<Bar> {
        let [a, b] = &self.market_pair;
        let get = |m: &HashMap<String, i64>, k: &String| m.get(k).copied().unwrap_or(0);
        Bar::hourly(
            get(&self.volume_traded, a),
            get(&self.volume_traded, b),
            get(&self.highest_stock, a),
            get(&self.highest_stock, b),
        )
    }
}

#[derive(Clone)]
pub struct Client {
    http: reqwest::Client,
}

impl Client {
    pub fn new() -> Result<Self> {
        let http = reqwest::Client::builder().user_agent(USER_AGENT).gzip(true).timeout(Duration::from_secs(60)).build()?;
        Ok(Client { http })
    }

    /// Fetches the digest for the hour starting at `ts` (must be hour-aligned).
    /// Retries on 429 using Retry-After, up to a few times.
    pub async fn hour(&self, ts: i64) -> Result<HourDigest> {
        for attempt in 0..4 {
            let res = self.http.get(format!("{BASE}/{ts}")).send().await?;
            let status = res.status();
            if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
                let wait = res
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.parse::<u64>().ok())
                    .unwrap_or(10 * (attempt + 1));
                tokio::time::sleep(Duration::from_secs(wait)).await;
                continue;
            }
            if !status.is_success() {
                bail!("currency exchange returned {status} for hour {ts}");
            }
            return Ok(res.json().await?);
        }
        bail!("rate limited too many times on hour {ts}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn to_bar_prices_by_vwap_and_ignores_outlier_ratios() {
        // Real shape: extremes say 1:305 and 1:1, volume says ~296.
        let m: Market = serde_json::from_str(
            r#"{"league":"L","market_pair":["D","E"],
                "volume_traded":{"D":20168,"E":5974046},"highest_stock":{"D":2195,"E":306355},
                "lowest_ratio":{"D":1,"E":305},"highest_ratio":{"D":1,"E":1}}"#,
        )
        .unwrap();
        let b = m.to_bar().unwrap();
        assert!((b.vwap() - 5974046.0 / 20168.0).abs() < 1e-9);
        assert_eq!((b.stock_a, b.stock_b), (2195, 306355));
    }

    #[test]
    fn to_bar_skips_one_sided_or_untraded_markets() {
        let m: Market = serde_json::from_str(
            r#"{"league":"L","market_pair":["C","D"],"volume_traded":{"C":5,"D":0},"highest_stock":{}}"#,
        )
        .unwrap();
        assert!(m.to_bar().is_none());
    }
}
