# Redesign decisions (December 2026)

The owner asked the assistant to make these choices while they were away. Each one keeps CLAUDE.md intact and can be changed later.

1. **Level titles.** Calmer names: Starter, Regular, Steady, Committed, Long term, Veteran, Legend (7 levels, same XP thresholds). XP, streaks and badges stay, as CLAUDE.md requires, but live on /xp and in one compact row on Portfolio.
2. **"Made ez".** The promise "Stock SIPs, made ez." appears on the landing hero and in metadata only. Not repeated in section headings.
3. **Commit pattern for money actions.** One pattern everywhere: an inline summary (`ReviewPanel`: what you pay, what you get, fees, network) directly above a single primary button. No extra confirm screen, no hidden numbers.
4. **Gold in themes.** The "Real assets" theme is renamed "Commodities". GLD (a buy-once Robinhood ETF token, not a vault asset) stays only as a clearly labelled preview that cannot be added to a plan, matching CLAUDE.md (no gold in vaults).
5. **Business verification (KYB).** Not added to onboarding. Business sign-up asks for name, country of registration, website, industry, team size and pay rhythm, nothing that needs documents.
6. **Dark mode.** Follows DIRECTION-V2 section 3.1: hard shadows stay black, surfaces move from navy to a deeper ink blue, Flat surfaces use a soft hairline, and functional edges (inputs, checkboxes) use a solid light cobalt `--line-strong` that reaches 3:1.
7. **Loudness.** Three levels from DIRECTION-V2: Poster (0 or 1 per screen, never next to a balance, price, fee or transaction step), Block (2px black edge and hard shadow: primary button, selected option, the one hero card), Flat (hairline or no border, no shadow; the default). Money screens are Flat apart from the primary button.
8. **Chartreuse means "act here".** As a fill only on the primary button, a selected main option, one data highlight and Poster moments (DIRECTION-V2). Nav states, count badges and other selected states use ink on sunken.
9. **Payday share.** Off by default (0%). The person turns it on; nothing is pre-selected.
10. **Testnet honesty.** On testnet, badges say "Test deployment" and never "Real".
11. **Radius and type scale.** DIRECTION-V2 wins over the audit: five radii (4, 8, 10, 14, 20) and its nine type steps, whole pixels only.
12. **Display font.** Archivo replaces Dela Gothic One for headings and is set in one CSS variable (`--font-display`), so it can be switched back in one line. Dela Gothic One stays for the SaveEZ wordmark and the single Poster line. This softens the "chunky blocky display type" in CLAUDE.md; revert the variable if the owner prefers the old look.

## Extra choices made by the page agents (accepted by the assistant, reversible)

13. **Businesses from prohibited countries** (Robinhood's prohibited list in web/lib/jurisdiction.ts) are refused at registration. US, Canada, UK and Switzerland may register; the form notes that people living there cannot invest a share of pay, only take it as cash.
14. **Saved every-payday plan.** On /pay, a person who already saved an every-payday plan (and may invest) starts from that plan, not from None, so a standing plan is not skipped by accident. Everyone else starts at None.
15. **Markets filter.** The "Only tokens SaveEZ can buy" chip became "Ready for a SIP" (the vault assets, 21 since 3 Dec 2026).
16. **Navigation.** Sell is also in the team member bar. Bars hold at most seven items so they fit at 1024px; Payday, Gifts or Research move into the menu where a bar has no room.
17. **Portfolio column** "Vs money put in" compares today's value with all money put in, so a sale or withdrawal reads as a drop; the tip says so.

Status: these are decisions. Whether each one is implemented and verified is tracked in the final report, not here.
