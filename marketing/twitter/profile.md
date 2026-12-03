# SaveEZ on X: profile

## Display name

**SaveEZ**

Alternative if you want the promise in the name (X allows 50 characters): `SaveEZ | Stock SIPs`

## Handle suggestions

Check availability on X before you decide. X handles are 4 to 15 characters, letters, numbers and `_` only. None of these were checked.

1. `@SaveEZapp`
2. `@getsaveez`
3. `@saveez_hq`

## Bio (max 160 characters)

Use this one:

> Stock SIPs, made ez. Set a recurring buy of stock tokens and hold them in your own vault. Live on testnet. Not advice. Not for US persons.

(138 characters)

Alternative that names the chain (it uses the Robinhood name, so it carries the "not affiliated" line):

> Stock SIPs, made ez. Recurring buys of stock tokens on Robinhood Chain, in your own vault. On testnet. Not for US persons. Not affiliated with Robinhood.

(153 characters)

Mainnet version (swap it in only once SaveEZ is live on mainnet):

> Stock SIPs, made ez. Set a recurring buy of stock tokens and hold them in your own vault. Now live on mainnet. Not advice. Not for US persons.

(142 characters)

## Location

`Onchain · testnet for now`

Change it to `Onchain` when SaveEZ is live on Robinhood Chain mainnet.

## Website

`https://saveez.app`

The live site. Since 3 December 2026 it runs the mainnet build (real money). The testnet build moved to `https://testnet.saveez.app`; link that one in any post that talks about test money.

## Profile picture and header

- Profile picture: `avatar-400.png` (or `avatar-1024.png`, X scales it down).
- Header: `banner-1500x500.png`. It says "Live on testnet · test money". At mainnet, swap it for `banner-mainnet-1500x500.png` ("Now live on mainnet"), which is ready.

## Pinned post

Pin the launch post from `launch-post.md` with `promo-card-1200x675.png` (or the video `promo-video-1280x720.mp4`) attached, and the thread under it. The thread holds the full notices, so a new visitor sees them right away. Re-pin a new post at mainnet.

## Brand voice: 5 rules

1. **Friendly and plain.** Short sentences. Say it like you would to a friend who is new to investing. "Pick a stock, set an amount, pick how often."
2. **No jargon without an explanation.** If a word needs a tooltip in the app (SIP, vault, collateral, liquidation), explain it in the same post or skip it. Write "Global Dollar (USDG)" the first time.
3. **No em dashes.** Use a full stop, a comma or a colon instead.
4. **No hype and no predictions.** No "to the moon", no price targets, no "next 100x", no return figures, no growth rates, no "guaranteed". Prices can fall and people can lose money. Never imply a return.
5. **Honest about what is real.** Say "testnet" and "test money, no real value" until mainnet. Use the corrected claims: recurring buys (not every buy) are checked against Chainlink; loans have no repayment date but can be liquidated; "no admin can take your money", and buys you switch on run on schedule within your limits. Never say "open source" or "audited". Add "Not investment advice. Not for US persons or restricted countries." to any post that pitches the product, and "SaveEZ is independent and is not affiliated with Robinhood." whenever a post uses the Robinhood name to describe SaveEZ.

## Notes for the owner

- "Hold it in a vault only you control" is the landing page wording and is on the header image. It is on counsel's review list (docs/LEGAL-REVIEW-PACK.md, question 33), together with the keeper exception (buys and sales you switch on run without a new signature, within your limits). If counsel changes that line, re-render the banner and the promo card from `source/`.
- Robinhood stock tokens are Reg S securities. Do not run paid ads that target the US, Canada, the UK or Switzerland, or the prohibited countries in web/lib/jurisdiction.ts.
- SaveEZ went live on mainnet on 3 December 2026, but the legal review is still not done. Until it is, keep the bio, location and header on the testnet wording above, or decide with counsel before swapping in the mainnet versions.
