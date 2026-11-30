# Themes: text for the /docs page

Source text for the `/docs#themes` section of the site (now the guide's Themes heading). The Themes page links here with "Learn more". It is written for people using the app, so it is short and plain. Copy it as is or trim it. Numbers match `web/lib/themes/policy.ts` and the assets match `web/lib/themes/catalog.ts`. Updated on 29 November 2026 for Robinhood Chain.

## Themes

Pick the themes you care about and a risk level. SaveEZ suggests a split for your next buys across Robinhood stock and ETF tokens, and you decide whether to use it. The split comes from fixed, published rules. No AI model picks your investments. This is information, not advice, and it does not aim to beat the market.

Themes only use tokens SaveEZ can buy on Robinhood Chain: the 22 SaveEZ assets. Two more Robinhood tokens, Sandisk (SNDK) and the gold ETF (GLD), appear in a theme as a preview only and are never bought. There is no crypto in Themes. Coinbase (COIN), Circle (CRCL) and Strategy (MSTR) are stocks whose business is crypto, so they share one small cap.

### Risk levels

| | Steady | Balanced | Bold |
|---|---|---|---|
| Stocks and funds | 70% | 85% | 88% |
| Small risk slice | 0% | 5% | 7% |
| Cash cushion (USDG) | 30% | 10% | 5% |

### Targets for new buys

Every suggested split keeps these targets:

- No single stock above 15%.
- No single theme above 40%. With one theme, at most 40% is invested; pick more themes to invest more.
- The AI and chips group (NVIDIA, AMD, Micron, Intel, Microsoft, Dell, Palantir and Sandisk) together at most 35%, because they tend to move together.
- Crypto-linked stocks (Coinbase, Circle, Strategy) together at most 5% on Steady, 10% on Balanced and 15% on Bold.
- Each volatile risk-slice name (SpaceX, Strategy, the oil fund) at most 2.5%.
- A cash cushion of at least 5% (20% on Steady).

These targets shape your **new** buys. They are not limits on what you hold: SaveEZ cannot sell for you, so a holding that rises can grow above its target and stay there. When that happens the Themes page shows a notice, and new money goes to other holdings first.

### The cash cushion

The cushion is not bought. On a payday plan it is paid to you in USDG with the rest of your salary. On a buy from your wallet it stays in your wallet.

### Using a split

- **From your salary:** save the split as your every-payday plan. Before each claim, the share you choose is bought into your own vault. Payday plans hold at most 6 assets.
- **From your wallet:** buy the split once (free), or set one recurring buy per asset, each with a set number of buys (0.15% fee on each recurring buy).

Each buy has a minimum set from the token's Chainlink price and your slippage setting. Stock prices freeze when US markets are closed, and SaveEZ refuses prices older than 26 hours, so buys over a weekend wait for Monday. Buying also stops for any asset whose token the issuer has paused.

### Market mood

Market mood summarises recent news about each stock in your themes. Each article is scored for direction (good or bad), materiality (does it change the business, or is it noise) and how sure the score is. Filings count most, opinion pieces and social posts least, and older news fades over a few days.

Mood does not predict prices and does not change your amounts. A serious event, such as a CEO leaving, confirmed by a filing or two reliable sources, is flagged so you can look at it.

Today, mood comes from a snapshot built by hand from public headlines on one date. It is not live data, and the page shows its date.

### Rebalancing with new money

Prices move, so your vault drifts away from the split. A holding is off target when it is more than 5 points, or more than a quarter of its target, away.

When you add money (a payday share or a buy from your wallet), the rebalance proposal sends it to the holdings below target first, and nothing goes to holdings above target. Very small amounts stay as cash. You see the proposal and sign it, or ignore it. Rebalancing does not add return; it keeps the mix closer to what you chose.

### Good to know

- Robinhood stock tokens may not be offered to US persons, are restricted in Canada, the UK and Switzerland, and are prohibited in some other countries. They carry no voting rights.
- The issuer, Robinhood Assets, can block addresses, pause tokens and burn tokens, including inside your SaveEZ vault.
- Prices can fall, a lot: in a backtest, every one of the stocks studied lost money in 2022. Tokenized assets also carry smart-contract, issuer, custody and liquidity risk. Nothing here is safe or guaranteed, and nothing is a recommendation to buy.
