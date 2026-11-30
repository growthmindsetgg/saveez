# Research data sources and their terms

Written for the team on 2026-11-19, moved to Robinhood Chain on 2026-11-29 (section 2: the research assets are now NVDA, AAPL, GOOGL and SPY, priced from their Robinhood tokens' Chainlink feeds; crypto and gold sources are switched off), and updated on 2026-11-20 for the research spec (docs/research/SPEC.md, section 5) on 2026-11-22 for the PR 71 review, and on 2026-11-25 for the owner's decision to price the stock tokens from chain (section 2) and the PR 71 re-review (sections 3 and 4). Every quote below was copied from the page linked next to it on that date. Where a page could not be read, it says so: please read it yourself before switching the source on for public pages.

"Display" means showing the numbers or headlines to users on the public site. "Internal" means the engine and the team or growth reviewers only. In code, a fact built from a source whose terms do not allow display carries `display: false` (the `Fact.display` field), so the engine can tell internal facts apart.

## Summary

| Data | Source | Key | Env var | Works with no key | Display |
|---|---|---|---|---|---|
| Crypto prices (1h, 1d; 1w and 1mo built from 1d) | Coinbase Exchange public candles | none | none | yes | **switched off**: no crypto research asset on Robinhood Chain (code kept, see 1) |
| NVDA, AAPL, GOOGL, SPY on-chain prices on Robinhood Chain (1d; 1w and 1mo built from 1d) | each Robinhood token's Chainlink feed and its main Uniswap v3 TOKEN/USDG pool; read over the Robinhood Chain RPC plus a checked-in backfill (empty until built) | none | `RESEARCH_RPC_URL` (optional, official public default) | yes | yes (`display: true`): public blockchain data, labelled as the token's on-chain price, not the exchange price |
| Rates, real yields, Fed target, dollar, VIX, S&P 500 trend, CPI, payrolls, unemployment | FRED (St. Louis Fed) | optional | `FRED_API_KEY` | yes (public CSV) | yes with citation, except S&P 500 and VIX facts: `display: false` unless `RESEARCH_SHOW_SP_VIX=1` (see 3) |
| FOMC meeting dates | Federal Reserve FOMC calendar page, plus checked-in 2026 and 2027 dates | none | none | yes | yes (US government) |
| CPI and jobs report dates | BLS release schedules, checked-in copy (BLS refuses automated clients) | none | none | yes (copy) | yes (US government) |
| PCE and GDP dates | BEA release schedule page, plus checked-in copy | none | none | yes | yes (US government) |
| Options expiry | computed in code | none | none | yes | yes |
| Headlines from reputable outlets (geopolitics, tariffs, export controls, sanctions, Fed, regulation) | GDELT DOC 2.0 API, filtered to a domain whitelist | none | none | yes, when GDELT is not rate limiting | headline, outlet, date and link only, with GDELT citation |
| Official releases | Federal Reserve, SEC and Treasury OFAC feeds | none | none | Fed and SEC yes; OFAC refused us (403) | yes (US government) |
| Company news (one side only) | Apple and NVIDIA newsroom feeds | none | none | yes | headline and link, confirm |
| Company filings | SEC EDGAR submissions API | User-Agent with contact | `SEC_USER_AGENT` | no: skipped with a problem line | yes (public records) |
| BTC and ETH funding rates | Binance USD-M futures public API, Deribit public API as fallback | none | none | **switched off** (no crypto research asset) | check terms |
| Stablecoin supply | DefiLlama stablecoins API | none | none | **switched off** (only read for crypto assets) | check terms |
| Bitcoin and Ether ETF flows | none | | | **no reading** | |
| Fed funds expectations (futures) | none | | | **no reading** | |
| Central bank gold buying | none | | | **no reading** | |
| Earnings dates (NVDA, AAPL) | none wired | | | omitted, with a problem line | |
| NYSE holidays and early closes | NYSE published calendar, in code for 2026 and 2027 | none | none | yes | yes |

With a key or User-Agent missing, or a source failing, the item is a "no reading" line in `problems` and nothing is filled in. Every fact carries its source name, a link and a time.

## 1. Coinbase Exchange public candles (crypto; switched off on Robinhood Chain)

No research asset uses this source since the move to Robinhood Chain (`PRICE_SOURCES` in prices.ts has no Coinbase entry). The notes below stay for when a crypto asset is added.

- Endpoint: `https://api.exchange.coinbase.com/products/{BTC-USD|ETH-USD|PAXG-USD}/candles`
- Docs: https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductcandles
- Rate limits: https://docs.cdp.coinbase.com/exchange/rest-api/rate-limits
- Quotes: "The maximum number of data points for a single request is `300` candles." "Requests per second per IP: 10". "Historical rates should *not* be polled frequently."
- How we use it: one hourly request plus up to 7 daily requests per asset per run, spaced 150 ms apart.
- Not read: the Coinbase market data terms page (https://www.coinbase.com/legal/market_data) returned HTTP 403 to our fetch. **team: please read it before public display.**

## 2. Robinhood stock and ETF tokens: on-chain prices on Robinhood Chain (onchain.ts)

Price NVIDIA, Apple, Alphabet and the S&P 500 ETF from their Robinhood tokens' own on-chain prices on Robinhood Chain (chain id 4663). Every fact says "on-chain price of the NVDA (AAPL, GOOGL, SPY) Robinhood token on Robinhood Chain, not the exchange price" and cites the feed or pool address with the round or block it was read at (links go to the official Blockscout explorer). Reads are read-only JSON-RPC calls: no wallet, no transactions, no keys. All addresses come from docs/robinhood-assets.json (read on chain on 2026-11-29, see docs/ROBINHOOD-CHAIN.md).

| Asset | Token (18 decimals) | Chainlink feed (8 decimals) | Main v3 pool (fee) | Cash side |
|---|---|---|---|---|
| NVIDIA | `0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC` | "RHNVDA / USD" `0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15` | `0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3` (500) | USDG is token0 |
| Apple | `0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9` | "Robinhood AAPL / USD" `0x6B22A786bAa607d76728168703a39Ea9C99f2cD0` | `0xAae0d815EE56e4092a5E5C2911E676Fea50B2d6D` (500) | USDG is token0 |
| Alphabet | `0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3` | "Robinhood GOOGL / USD" `0xF6f373a037c30F0e5010d854385cA89185AE638b` | `0x34D0dC122CF9A8Eb296fC5e0D3A233625D7d19b7` (500) | USDG is token1 |
| S&P 500 ETF | `0x117cc2133c37B721F49dE2A7a74833232B3B4C0C` | "RHSPY / USD" `0x319724394D3A0e3669269846abE664Cd621f9f6A` | `0xa7Bb1AC63BBaB0C44316E6c8C455213441689167` (500) | USDG is token1 |

Checked again on every run: chain id 4663, the feed's `description()` and `decimals()`, and the pool's token0 and token1 (USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168`, 6 decimals, on the side shown above).

How the bars are built: the same NYSE-session rules as before. A trading day's bar runs from the previous close to that day's close; open is the price carried in from the last round before the window, high and low span every round in it, close is the last round at or before the close. A session with no round is skipped and reported, never filled. No hourly bars.

Things that differ from a normal price feed (docs/ROBINHOOD-CHAIN.md):

- The feeds price one token, dividend multiplier included (`uiMultiplier`), so the token price drifts above the share price over time.
- The stock feeds stop updating outside market hours and hold their last price over weekends and holidays (42 to 62 hours old on a normal Sunday). Daily bars follow NYSE sessions, so this is expected; a stale current price on a weekday is a problem line.
- There is no Chainlink L2 sequencer uptime feed for Robinhood Chain.

Cost and the backfill (`onchain-backfill.json`, written by `build-onchain-backfill.ts`):

- The checked-in backfill is EMPTY: the history of the earlier network was removed. Until someone runs `cd web; node lib/research/data/build-onchain-backfill.ts` against Robinhood Chain (an archive RPC in `RESEARCH_RPC_URL` is best), each run reads only the newest `MAX_TAIL_ROUNDS` (2,000) Chainlink rounds, so the daily history is short and long-window readings (200-day average, 52-week range, monthly chart) are "no reading".
- The official public RPC (`https://rpc.mainnet.chain.robinhood.com`) is rate limited and not meant for production; `eth_getLogs` allows 10,000,000 blocks per query (100,000 with an OR-list topic) and at most 10,000 logs. Pool volume needs Swap logs with block timestamps; if the RPC sends logs without `blockTimestamp`, volume is a "no reading" line and prices are unaffected.
- The run's on-chain read has a 15-second budget and 8-second request timeouts; anything not read is a problem line.
- The stored tail (`DataDeps.onchainTail`, table `research_onchain_tail`) works as before: rounds and pool hours read after the backfill are saved and the next run continues from them.
- The recorded RPC answers in `fixtures/onchain.json` and `fixtures/run.json` are from the earlier network. Tests replay them through the same reader with `fixtures/recorded-onchain-setup.ts`; re-record them for Robinhood Chain with `record-fixtures.ts` when network access and keys are available.

Honest limits:

- The RPC operator's terms were not read in this pass: check them, or set `RESEARCH_RPC_URL` to a provider you have terms with (Robinhood recommends Alchemy). The data itself is public blockchain state.
- The S&P 500 index level from FRED stays `display: false` (section 3); the SPY token price is shown instead.

## 3. FRED (St. Louis Fed): macro series

- Without a key: `https://fred.stlouisfed.org/graph/fredgraph.csv?id=SERIES&cosd=START`. With `FRED_API_KEY`: `https://api.stlouisfed.org/fred/series/observations` (falls back to the CSV if the API fails).
- Series: DGS2, DGS10 (Treasury yields), DFII10 (10-year real yield), DFF (effective fed funds), DFEDTARL and DFEDTARU (target range), DTWEXBGS (broad dollar index), VIXCLS (VIX), SP500, CPIAUCSL and CPILFESL (CPI and core CPI, year over year), PAYEMS (payroll change), UNRATE.
- Computed in code: changes over 5 and 20 observations, the 2s10s curve, the target range, CPI year over year, the payroll change, and whether the S&P 500 is above its 50- and 200-day averages.
- Terms: https://fred.stlouisfed.org/legal/. Attribution to the original source "accessed through FRED" is required. Quote: "Series with a copyright notice are owned by third parties and have special restrictions."
- The SP500 series page says: "Reproduction of S&P 500 in any form is prohibited except with the prior written permission of S&P Dow Jones Indices LLC." So we **never publish the S&P 500 level**. Its percent changes and the trend against its averages, and every VIX fact (VIXCLS is owned by Cboe; its notice is on https://fred.stlouisfed.org/series/VIXCLS), are kept for the engine but carry `display: false` until `RESEARCH_SHOW_SP_VIX=1` is set (off by default). team decision of 2026-11-25: the FRED S&P 500 figures stay `display: false`; the deSPXA token's on-chain price (section 2) replaces them for display.
- No look-ahead (macro.ts, `releasedFrom`): FRED dates an observation by the period it measures, not by its release, so each series has a release lag. Daily series are used from the day after the observation. CPI is used from the day after its BLS release when the month is in the checked-in BLS schedule (events.ts, through December 2027), otherwise from the 16th of the next month. Payrolls and unemployment are used from the day after the jobs report when it is checked in, otherwise from the 11th of the next month. A run dated on a release day does not see that release (BLS publishes at 8:30 a.m. New York time, after the 12:00 UTC run). Example: October CPI (dated October 1) is not visible in a run on October 20. A run that passes its real time as `cutAt` (the daily note at 22:30 UTC) also sees a release from earlier that day where the publisher states the time: H.15 and H.10 at 4:15 p.m. New York, BLS at 8:30 a.m. New York (`releaseInstant`). VIX, S&P 500 and the target range keep the day-after rule, because FRED does not document when it posts them.
- Run time for prices (gather.ts, `cutSeries`): bars are cut at 12:00 UTC on the run date (the weekly run and every backfill), or at `cutAt` when the caller passes it, capped at the end of the run date and at the clock. Only bars whose period has ended by then are kept, so a 22:30 UTC run includes that day's NYSE session (closed at 21:00 UTC in winter, 18:00 UTC on an early close) and crypto hours up to 22:00, but not the crypto UTC day, which is still open.
- Federal Reserve releases (fixed 2026-11-25, pages read that day): H.15 (DGS2, DGS10, DFII10, DFF): "The release is posted daily Monday through Friday at 4:15pm" (https://www.federalreserve.gov/releases/h15/; the page names no time zone), and the release dated November 24, 2026 ends with November 23, so day D's rates are used from the day after the next Board business day. H.10 (DTWEXBGS): "On Mondays at 4:15 p.m." for "the previous business week", the next business day after a Monday holiday (https://www.federalreserve.gov/releases/h10/), so a Monday run sees the dollar through the Friday before last. Board holidays from https://www.federalreserve.gov/aboutthefed/k8.htm: a Sunday holiday moves to Monday, and for a Saturday holiday the Board is closed on Friday (`isFedHoliday`).
- BLS release days (fixed 2026-11-25): `BLS_RELEASED_FOR` in events.ts maps each CPI and jobs reference month to its real release day, read from the BLS release archives (https://www.bls.gov/bls/news-release/cpi.htm, https://www.bls.gov/bls/news-release/empsit.htm) and the 2025 lapse page (https://www.bls.gov/bls/2025-lapse-revised-release-dates.htm). The 2025 shutdown moved the September 2025 jobs report to November 20, 2025, cancelled October 2025 CPI (never visible), put October 2025 payrolls into the December 16, 2025 report (no October unemployment rate) and moved November 2025 CPI to December 18; the early 2026 lapse moved January 2026 CPI to February 13 and jobs to February 11. Releases were matched by calendar month before, which let a backfill see delayed data early.
- Revisions: for a backfill (run date before today) with `FRED_API_KEY` set, the API is asked for the ALFRED vintage as of the run date (`realtime_start` and `realtime_end` set to it), so values are the ones first published. The public CSV has no vintages, so a backfill without a key uses revised values and the run log says so; a keyed ALFRED call that fails and falls back to the CSV adds its own problem line.
- **team note on the FRED API key:** the API terms reportedly prohibit using FRED content "to build or train AI systems" and caching it. We only pass current readings to the model as context and do not train anything, but please read the API terms before setting `FRED_API_KEY`. The public CSV path works without the key.
- Treasury yields (H.15), the dollar index and the fed funds rate are Federal Reserve data; CPI, payrolls and unemployment are BLS data, all US government works.

## 4. Official calendar

- FOMC: https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm, parsed in code. On 2026-11-20 it listed 2026 but not yet 2027, so 2027 (and January 2028) come from the press release of November 12, 2026, https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm. The October 26-27, 2027 meeting is a strategy meeting with no policy decision announced, and is labelled that way. Decisions are at 2:00 p.m. New York time.
- Re-checked 2026-11-22: the page now lists 2027 with the same dates (January, March, April, June, July, September, October strategy meeting, November; no December meeting) and January 25-26, 2028. Neither the page nor the press release marks 2027 meetings with a Summary of Economic Projections yet (the page's asterisk). The checked-in copy marks March, June and September 2027 by the usual pattern (projections at the March, June, September and December meetings), and the event says "expected by the usual quarterly pattern (not yet marked by the Fed)". November 2027 is left unmarked because there is no December meeting to follow the pattern. When the page stars a 2027 meeting, the page's marks win.
- When the FOMC, BLS or BEA page cannot be read, the run log says so and the checked-in copy is used; events from a copy cite it as "checked-in copy read (date)", never as the live page.
- CPI and the jobs report: https://www.bls.gov/schedule/news_release/cpi.htm and https://www.bls.gov/schedule/news_release/empsit.htm. BLS answers HTTP 403 to automated clients, so `BLS_FALLBACK` in events.ts holds the dates the pages listed on 2026-11-20 (through December 2027). The code still tries the page first.
- PCE and GDP: https://www.bea.gov/news/schedule, parsed in code; `BEA_FALLBACK` holds the four releases it listed on 2026-11-20 (through December 23, 2026). BEA publishes only a few weeks ahead, so after that a failed page is a "no reading" line.
- events.test.ts fails once the FOMC or BLS copies run out and prints a warning 120 days before.
- Options expiry is computed: third Friday of the month for US equity and index options (moved earlier on an NYSE holiday), last Friday at 08:00 UTC for Deribit's monthly Bitcoin and Ether options.
- Fed speeches and earnings dates are not included yet: no official machine-readable schedule is wired. Earnings are reported as omitted, never guessed.

## 5. Headlines from reputable outlets (GDELT)

- API: `https://api.gdeltproject.org/api/v2/doc/doc?query=...&mode=artlist&format=json`, docs: https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/
- Terms: https://www.gdeltproject.org/about.html: datasets are "available for unlimited and unrestricted use for any academic, commercial, or governmental use of any kind without fee", and use "must include a citation to the GDELT Project and a link to this website."
- Rate: GDELT asks for at most one request every 5 seconds. We send 7 a run (6 assets and the market), 5.5 seconds apart, and retry once after 6 seconds on HTTP 429. On 2026-11-20 GDELT answered 429 to every request from our network, so the recorded fixture uses synthetic GDELT responses (marked "TEST FIXTURE") and a live run may log "no reading" for headlines.
- GDELT refuses long queries: with all twelve domains in the query it answered "Your query was too short or too long." So each query names only Reuters, AP, Bloomberg, CNBC and the FT (plus the WSJ, or CoinDesk for crypto) and stays under 200 characters (a test checks this).
- Domain whitelist (checked again in code on the host name of every article's link, `new URL(url).hostname`, not GDELT's `domain` field; subdomains such as www. pass, lookalikes such as reuters.com.evil.io do not): reuters.com, apnews.com, bloomberg.com, ft.com, wsj.com, cnbc.com, bbc.co.uk, bbc.com, nytimes.com, economist.com, theguardian.com, npr.org; plus coindesk.com for the crypto assets only.
- Topics per asset are in `GDELT_TOPICS` (tariffs, export controls and China for NVIDIA, antitrust and China for Apple, regulation and ETFs for crypto, central banks and sanctions for gold, Fed and conflicts for the market). Tags such as "geopolitics", "tariffs", "export-controls", "sanctions", "fed", "regulation" are set by code (`TOPICS` in headlines.ts).
- We keep the headline, the outlet, the date and the link, and never fetch the article, so paywalled outlets are not scraped. **team: the spec asks for a licensed news API; GDELT is a free open index of headlines, not a licence to the articles. A licensed feed is still your decision.**

## 6. Official feeds

| Feed | URL | Status 2026-11-20 |
|---|---|---|
| Federal Reserve press releases | https://www.federalreserve.gov/feeds/press_all.xml | 200 |
| SEC press releases | https://www.sec.gov/news/pressreleases.rss | 200 |
| US Treasury OFAC recent actions | https://ofac.treasury.gov/system/files/126/ofac.xml | 403 to our client, reported as "no reading" |

Treasury press release feeds on home.treasury.gov timed out for us and are not wired. The market input takes every official item from the last 7 days; an asset takes the items that match its keywords (`ASSET_KEYWORDS`).

## 7. Company newsroom feeds (one side)

| Asset | Feed |
|---|---|
| Apple | https://www.apple.com/newsroom/rss-feed.rss |
| NVIDIA | https://nvidianews.nvidia.com/releases.xml |

At most 3 per asset, tagged "press-release". When a company's releases are the only headlines for an asset, the run log says so. We store headline, link, date and a quote of at most 25 words from the feed's own summary. **team may want to confirm** display of these headlines.

All headline text is untrusted: cleaned with the Themes guard (`sanitizeText`, `safeUrl` from `lib/themes/mood.ts`), and any item that reads like instructions to an AI is dropped and logged.

## 8. SEC EDGAR (filings)

- `https://data.sec.gov/submissions/CIK##########.json`, docs: https://www.sec.gov/search-filings/edgar-application-programming-interfaces ("These APIs do not require any authentication or API keys to access.")
- Fair access, https://www.sec.gov/os/accessing-edgar-data: "Current max request rate: 10 requests/second." and "Please declare your user agent in request headers".
- **team: set `SEC_USER_AGENT`** to a company name and a contact email you control. Without it EDGAR is skipped and the run log says so.

## 9. Crypto flows

- Funding rates: Binance `https://fapi.binance.com/fapi/v1/fundingRate` (docs https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Get-Funding-Rate-History). Binance refuses some regions with HTTP 451, which may include US cloud regions such as Vercel's default, so Deribit `https://www.deribit.com/api/v2/public/get_funding_rate_history` (docs https://docs.deribit.com/) is the fallback. We publish the latest 8-hour rate and the 7-day average, annualised. Neither venue's terms page was read in this pass: **check before display**.
- Stablecoin supply: DefiLlama `https://stablecoins.llama.fi/stablecoins?includePrices=false` (docs https://api-docs.defillama.com/), summed over USD-pegged stablecoins, with the 7-day and 30-day change. It gives current figures only, so a backfill for an earlier date is "no reading". Terms not read in this pass: **check before display**.
- ETF flows: issuer pages and aggregators either have no machine-readable feed or terms that do not clearly allow automated use. **No reading** until the team picks a source.
- Gold: real yields and the dollar come from FRED. Central bank buying (World Gold Council) is **no reading** until its terms are checked.

## 10. NYSE trading calendar

- https://www.nyse.com/markets/hours-calendars: holidays and 1:00 p.m. early closes for 2026 and 2027 are in calendar.ts. Add 2028 from the same page before the end of 2027.

## Recorded fixtures

`fixtures/*.json` hold responses keyed by URL, so `npm test` never uses the network. `mAAPL.json` (2026-11-19) holds the Apple newsroom and a trimmed SEC EDGAR response (the previous stock provider's responses were removed). `run.json` holds a whole run recorded on 2026-11-20 by `record-fixtures.ts run`: Coinbase, FRED, the Fed, BEA and BLS pages, Fed and SEC feeds, Binance or Deribit and DefiLlama as returned (large responses trimmed to the fields our parsers read, as its `note` says), plus synthetic GDELT responses because GDELT rate limited us; it has no on-chain answers, so its stock assets show the "on-chain price read failed" path. `onchain.json` holds the Base JSON-RPC answers recorded on 2026-11-25 by `record-fixtures.ts onchain --backfill=...` for the three stock tokens, per asset and keyed by method and parameters (never the RPC URL), with the backfill copy they were recorded against: a copy truncated 100 AAPL rounds, 300 NVDA rounds and 7 days of deSPXA pool logs early, so the replay exercises the run-time tail. No keys are stored in the fixtures.

Run-time failures: a failed head-block read or price batch is retried once. If it still fails, the daily bars come from the backfill and the stored tail alone, with no current price, and a problem line says so. A wrong chain or a contract that is not the configured one still stops the read. The deSPXA oracle's own feed (`0x97165...`, reader-restricted: it reverts NotTolled for most callers) is read on its own and is optional: without it the loan price is dated at the head block.
