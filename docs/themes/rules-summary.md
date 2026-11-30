# Rules and constraints that shape Themes

The outside rules Themes has to respect: who may use Robinhood stock tokens, what we may and may not claim, and how the tokens on Robinhood Chain must be handled. Updated on 29 November 2026, when SaveEZ moved from Base to Robinhood Chain (chain id 4663). Re-check the sources before relying on any detail, because issuer terms and Robinhood's documentation can change.

Sources:
- Stock tokens: https://docs.robinhood.com/chain/stock-tokens
- Building with stock tokens: https://docs.robinhood.com/chain/building-with-stock-tokens
- Oracles and price feeds: https://docs.robinhood.com/chain/oracles-and-price-feeds
- Restricted jurisdictions: https://docs.robinhood.com/rhj/restricted-jurisdictions
- Chainlink tokenized equity feeds for Robinhood: https://docs.chain.link/data-feeds/tokenized-equity-feeds/robinhood
- What SaveEZ read on chain, and how: `docs/ROBINHOOD-CHAIN.md` and `docs/robinhood-assets.json`

## Restrictions Themes must respect

- **Who may buy.** Robinhood stock tokens are Reg S debt securities issued by Robinhood Assets (Jersey) Limited. They may not be offered, sold or delivered in the United States or to US persons. Offers are also restricted in Canada, the United Kingdom and Switzerland, and Robinhood lists "Prohibited Investor" jurisdictions (Cuba, Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan, Myanmar and Venezuela, as of 29 November 2026). Every Themes buy flow sits behind the same country check and self-attestation as the rest of the app (`web/lib/jurisdiction.ts`, `web/lib/server/geo.ts`); read-only views at most for blocked visitors. These checks are an IP lookup and a self-declaration, not proof of residence, and the list needs a legal review before launch.
- **No endorsement claims.** Do not imply a relationship with or endorsement by Robinhood, Paxos, a token issuer, or any company whose stock appears in a theme.
- **No rights claims.** Do not claim the tokens give rights in the company, such as voting rights. They give economic exposure only.
- **Compliance is the team's responsibility.** Securities, consumer protection, money transmission and data protection law may all apply. For Themes this means: information, not advice, and no pooled fund (see concept.md).
- **No hype.** Never present a theme as a way to beat the market. Scores describe, they do not predict.

## Handling Robinhood stock tokens correctly

- Stock tokens at the core, handled properly, not as a side feature.
- Prices: each token's Chainlink feed returns the price of one token with the dividend multiplier already applied, so it is not scaled again. Feeds publish 24/5 and hold their last price over weekends and holidays; use a staleness limit (SaveEZ's PriceGuard: 26 hours) and treat a closed market as "wait", not as a broken feed.
- Corporate actions: read the token's `oraclePaused()` and do not buy while it is on. Robinhood calls it advisory and recommends the staleness check as the main guard.
- No Chainlink L2 sequencer uptime feed exists for Robinhood Chain. Robinhood's docs say to check one but give no address, so there is no on-chain sequencer check; watch the status page instead.
- Issuer controls: one shared registry holds a blocklist and a global pause, every token has its own pause and an `adminBurn`, and all tokens upgrade together through one beacon. Any of these can stop buys or remove tokens from a SaveEZ vault. Show this in the disclosures.
- Liquidity: size buys with measured price impact (`quote1kUsdg` and `quote10kUsdg` in `docs/robinhood-assets.json`), never with pool TVL, and use only the pool pinned for each asset.
- A clear explanation of every automated decision, in a "why" card and the decision log.
