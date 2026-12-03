# SaveEZ weekly points program: research and design

Status: built (rules version 3) and live on testnet. Updated 2 December 2026: rules version 2 (round 2 audit R2-D01 to D12: points need real money moved and kept) and version 3 (cluster detection and vault log batching, section 2.11). Code: web/lib/points (rules, scoring, epochs, hashes), web/lib/server/points (chain reads, job, store, API), web/app/(app)/points, web/scripts/verify-points.mjs.

## 1. Did a points program exist? What happened to it

Short answer: **a weekly points program was never built, planned in a document, or removed.** What exists is XP (streaks, levels, badges). The site copy calls XP "points" in a few places, which is probably what the owner remembers.

### What was built (all still in the repo)

| What | Where | Commit |
| --- | --- | --- |
| XP maths: 40 XP per asset held, 60 per active plan, 25 per recurring buy run, 15 per streak buy, 50 per badge. 9 badges, levels, titles, streak rules. Pure functions, derived only from one wallet's current on-chain state. No database. | `web/lib/game.ts`, `web/lib/game.test.ts` | 3431f16 (30 Nov), revised in f291aca (2 Dec) |
| "How XP works" page | `web/app/xp/page.tsx` (has uncommitted edits in the working tree now) | 3431f16, f291aca |
| Progress card on the portfolio, level chip, badge grid, confetti | `web/components/app/progress-card.tsx`, `web/components/fx/game-ui.tsx`, `web/components/fx/confetti.ts` | 3431f16, f291aca |
| Agent side: tool `get_progress` (wallet in, XP, level, streak, badges out) and `explain` topic "xp" | `web/lib/server/agent/tools.ts`, `web/lib/server/agent/xp.test.ts`, `web/lib/chat/*` | 3431f16 |
| Docs | `docs-site/src/pages/09-gamification.html`, glossary, FAQ; `README.md` line 27 | 3431f16 |

The docs copy that says "points" (`docs-site/src/pages/09-gamification.html` lines 9 to 10: "Every good money habit earns points ... The points have no cash value") is about XP. The product rule is already "XP rewards habits, not amounts", with no cash value.

### What was only discussed

- 30 Nov 2026 (owner message in the earlier session, transcript `03919a4e...jsonl`, line 6441): "we need XP explanation and tutorial or start with basics at the time of registration, and make sure agents can understand". That produced the /xp page, the onboarding tour and the agent XP docs. It asked for an explanation of XP, not a weekly program.
- Same message: an admin portal with users, agents, daily and total visits and usage. That became `/admin` (`web/app/admin/*`, `web/lib/server/analytics/*`, `docs/ADMIN.md`). It counts requests and page views, not wallet activity, and keys nothing by address.

### What was never shipped or never existed

- No weekly points, no epochs, no leaderboard, no snapshot table. `git log --all -S"weekly points"` and `-S"leaderboard"` return nothing. The only "points" matches in `git log -S` are unrelated words (design-doc "point", `points` fields on the /start page, "touch points").
- Searching all four Claude transcripts for `points`, `weekly`, `reward`, `leaderboard`, `airdrop`, `season` found no request for a points program. One owner message mentions "Monad season" (a different topic, an image brief, session `8a1d6be5`). The original request may have been spoken in a session that was not saved here, or it was a plan the owner expected rather than one that was asked for in these transcripts. I could not confirm either.
- Nothing was deleted. `git log --diff-filter=D` shows only two deleted landing files (`web/components/landing/marquee.tsx`, `shapes.tsx`), and `phone-mock.tsx` is deleted in the working tree. None is about points.
- Nav (`web/components/shell.tsx`) has no Points or XP entry; /xp is reachable from links only. That is the likely meaning of "vanished from the website": the XP page and progress card exist but are not prominent, and the redesign (DIRECTION-V3, section 9) made gamification "a quiet reward".

Other facts that matter for the design:

- No agent identity exists in code. Grep for ERC-8004, agent registry, API key, `x-agent`: nothing. The agent API is open ("No sign-up and no API key", `web/app/agents/page.tsx`). Analytics classifies agent requests only by user agent and path (`web/lib/server/analytics/classify.ts`) and stores counts in Upstash Redis, not by wallet.
- Supabase today: `profiles`, `employees`, `businesses`, `keeper_state`, `recurring_plans`, `research_*`, `gifts` (`supabase/schema.sql`). RLS on, no policies, service role only. This is the pattern to copy.
- Cron today (`web/vercel.json`): keeper `*/15 * * * 1-5` (every 15 minutes on weekdays) plus `0 0 * * 6`, research runs, and weekly research on Mondays 12:00 to 21:00 UTC. The keeper route is guarded by `CRON_SECRET` (`web/app/api/keeper/route.ts`, `cronAuthorized`).

## 2. Design: weekly points

Principles, taken from CLAUDE.md:

- Points are an activity record. No cash value, not a token, not a promise of one, cannot be bought, sold or transferred. No fee changes, no custody, nothing touches the contracts.
- Reward steady use, not size. Diminishing returns on dollars, caps per week.
- Do not push people to trade. Copy says "a record of what you did", never "earn more by trading more". Exits (sell, repay, withdraw) are never penalised.
- Testnet week 0 started Monday 30 November 2026; mainnet week 0 starts Monday 7 December 2026, 00:00 UTC (owner decision, 3 Dec 2026; `POINTS_GENESIS` in web/lib/points/rules.ts). Both labelled.

### 2.1 What counts

All amounts are USDG (6 decimals) taken from event fields, never from a price feed. The scored address is the person: `user`, `owner`, `employee` or `sender` in the event, or the vault's owner (mapped from `VaultFactory.VaultCreated(employee indexed, vault)`).

| Activity | Event (contract) | Address scored | Base | Dollar part | Notes |
| --- | --- | --- | --- | --- | --- |
| Recurring buy ran | `PlanExecuted` (SipRouter) | `user` | 20 | yes | Counts whoever ran it. `Invested` with `recurring=true` is skipped (no double count). |
| One-time buy | `Invested` with `recurring=false` (SipRouter) | `user` | 10 | yes | |
| Sell at market | `Sold` (SellRouter) | `owner` | 8 | yes (half weight) | Exit is welcome, not rewarded as volume. |
| Limit order filled | `OrderFilled` (SellRouter) | `owner` | 8 | yes (half weight) | Placing an order earns nothing. |
| Payday claimed with a share | `Claimed` where `sipUsdc > 0` (Payroll) | `employee` | 15 | yes on `sipUsdc` | Salary paid out is not counted. |
| Business runs payroll | `RunCreated` (Payroll) | `employer` | 15 | yes (half weight), on what went to OTHER people | Salary assigned to the employer itself (`SalaryAssigned`) is subtracted. |
| Borrow | `Borrowed` (EmployeeVault) | owner of vault | 10 | none | Once a week. No amount part, so size earns nothing. Not counted if the same loan is repaid in the same week. |
| Repay | `Repaid` (EmployeeVault) | owner of vault | 10 | none | Once a week, and only if the loan was open at least 24 hours. |
| Start earning on idle USDG | `EarningStarted` (EmployeeVault) | owner of vault | 5 | none | Once a week. Not counted if `EarningStopped` follows the same week. |
| Gift sent | `GiftOpened` (GiftBox), sender read from the gift record | sender | 10 | none | Counted only when the box is OPENED. A revoked, declined or refunded box scores nothing. |
| Gift opened | `GiftOpened` (GiftBox) | recipient | 5 | none | |
| Not counted | plan set or changed (`PlanSet`), stock deposits and withdrawals, collateral moves, fee events, `ExecutorSet`, cancels, expiries, `GiftCreated` | | 0 | | No money moves, or the money comes straight back. Removed in version 2 (round 2 audit D01, D02). |

Every counted action needs at least 5 USDG of value that actually moved (an event amount, or the gift record's amount for gifts), never a setting. Points follow net flows: an action that is reversed inside the week (gift taken back, loan repaid, cash taken out of earning) does not add to the score.

Not in v1: one-time buys made on Markets through KyberSwap or Velora. They are not SaveEZ events, so they cannot be verified from SaveEZ logs. Add later by recording the prepared transaction and matching the on-chain transfer (same method as the agent matching below).

### 2.2 Weights, minimums and caps

Per qualifying action (integer maths, deterministic):

```
if usd < MIN_USD (5 USDG): action earns 0
points = base + dollarPoints(usd) * weight
dollarPoints(usd) = floor( 12 * log2(1 + usd / 10) )     // integer table or fixed-point
weight = 100% for buys and payday shares, 50% for sells, limit fills and payroll runs, none for borrow, repay, earn and gifts
```

Examples: $5 weekly buy = 20 + 7 = 27 (the formula gives 7 for $5; an earlier draft said 12). $50 buy = 20 + 31 = 51. $5,000 buy = 20 + 107 = 127. Amounts grow the score slowly, so "a $5 plan counts" stays true. The page does not advertise the amount part.

Weekly limits per address:

- Dollar part capped at 300 points a week in total.
- Base points: each category at most 5 actions a week count (the 6th earns nothing), borrow, repay and earn once a week.
- Same asset, same day, same category: only the first qualifying action counts.
- Consistency bonus: +10 per distinct UTC day with at least one scored action (max 7 days, so +70).
- Plan streak bonus: +10 per consecutive epoch with at least one `PlanExecuted`, capped at +50. Uses chain history, not the lossy `planStreak`.
- Hard cap 1,000 points a week per address.
- A minimum of 20 points in a week is needed to appear on the leaderboard (a cosmetic floor, the score is still recorded).

### 2.3 Anti-sybil and wash activity

Points have no cash value, so the aim is a fair leaderboard and clean data, not an arms race. Rules:

1. Dollar-weighted with diminishing returns and a hard cap, so splitting across wallets gains almost nothing (the base is capped per category and the cap is the same per wallet, so many wallets just give many small scores that never reach the leaderboard floor).
2. Minimum 5 USDG per action.
3. Self-transfers excluded: gift `sender == recipient`, a payroll run's salary to the employer itself, an employee claiming from their own run.
4. Buy then sell of the same asset by the same address inside 24 hours: the sell scores 0 (the buy already scored). Markets buys are not SaveEZ events, so they are not seen (open item).
5. Loops net out: borrow repaid in the same week scores once (the repayment); a repayment inside 24 hours of the borrow scores 0; cash taken out of earning the same week does not count; a gift counts only once opened.
6. Contract and keeper addresses never score (SaveEZ contracts, keeper, fee recipient, `executor` field when not the user).
7. Cluster flag only, never auto-ban: `flagged=true` hides a wallet's week from the public leaderboards and the all-time total while a person reviews it, and keeps its data and its points. Detection is built (rules version 3, section 2.11): a deterministic heuristic in the weekly job sets the flag with a machine-readable reason, never bans, and never overrides a person's decision (unflag included).
8. Faucet money: test USDG from the faucet counts on testnet, tagged `chain=46630`, labelled "test" everywhere, kept out of any mainnet total.
9. Points never move between addresses. There is no claim step, so nothing to phish.

### 2.4 Tracks: people and agents

Two labels per address per week, `person` or `agent`, plus a "mixed" display when it is close.

Identification (nothing in the repo identifies agents today, so this is new):

1. **Prepared by the agent API.** Every `prepare_*` call logs `agent_prepares(wallet, surface, tool, to, calldata_hash, at)` (hash only, never calldata). An action is tagged `agent_assisted` only when the transaction that produced it carried exactly that prepared calldata: the job reads the transaction input and matches its sha256 to a prepare of the SAME wallet in the 24 hours before. Calling the open agent API for someone else's wallet therefore changes nothing for them.
2. An address is on the **agent track** for the week when at least half of its scored actions are `agent_assisted`. Otherwise **person**. The chat assistant also prepares transactions but it acts for a person, so it counts as `person` (tag `chat`).
3. **Self-declared** (optional, v2): `POST /api/agent/register` takes `{address, name, signature}` where the signature is an EIP-191 message "SaveEZ agent registration". No key, no cost, no custody. It fixes the label to agent for that address. This is the caller's statement, like `attested`.
4. **ERC-8004 or an agent registry**: none exists in the code. Do not promise it. Check whether an identity registry is deployed on Robinhood Chain before v2; if so, a registered `agentId` owner address can be auto-labelled.

A person who signs an agent-prepared transaction is still a person using an agent; the track is a label for the leaderboard, not a judgement. Honest limit: the prepare log is the caller's statement, so the label can be wrong. It never changes points.

### 2.5 Epoch and computation

- Epoch: **Monday 00:00:00 UTC to the next Monday 00:00:00 UTC** (half-open). Epoch 0 starts on the Monday set in `web/lib/points/rules.ts` (testnet: 2026-11-30, the week of the deployment). Separate numbering per chain id.
- Boundaries are blocks, not times: find `from_block` (first block with timestamp >= start) and `to_block` (last block with timestamp < end) by binary search on block timestamps, and store both. This makes the job reproducible.
- Finality: the weekly job runs Monday 02:00 UTC and only uses blocks at least 600 blocks (about 2.5 minutes at 0.25 s blocks, but treat as a safety margin) older than the head; the epoch is closed as soon as `to_block` is final. An Orbit chain can still reorg its unconfirmed tail, so finalise only once the head is far past `to_block`.
- Vaults: the set of genuine vaults is built from the factory's `VaultCreated` logs and kept in `keeper_state` (`points:vaults:<chain>`); events from any other address are dropped, and no unknown contract is ever probed.
- Input: `eth_getLogs` for the SaveEZ addresses and event topics in `[from_block, to_block]`, paged in chunks (public RPCs cap ranges; follow the paging used in `web/lib/research/data/onchain.ts`). Vault events are filtered by the list of vault addresses from `VaultCreated`. No `eth_call` at old blocks, so the "historical state is not available" problem does not apply.
- Pure function `scoreEpoch(events, rules, vaultOwners, agentPrepares) -> rows`. No clock, no randomness, no network. Sort events by `(blockNumber, logIndex)`. Output rows are sorted by address.
- Verifiable: the epoch row stores `rules_version`, `from_block`, `to_block`, `events_hash` (sha256 of the canonical event list) and `scores_hash` (sha256 of the canonical score list). A script `web/scripts/points-verify.ts <chain> <epoch>` recomputes from any RPC and compares hashes. Agent-assisted tags depend on the prepare log (server data), so the score is split in two numbers: `chain_points` (fully reproducible from logs) and the track label (server data, shown separately). Points never depend on the prepare log.
- Rules are versioned (`RULES_VERSION` in rules.ts, now 3). A change applies from the next epoch and closed (final) epochs are never rescored. A provisional epoch stored under an older version is simply recomputed by the next run (a provisional epoch is always replaced), and reading progress saved under another version is thrown away. A final epoch scored under version 2 stays as it is: it has no cluster flags and the verify script refuses to check it with version 3 code (old rule sets are not kept), see section 2.11.

### 2.6 Storage (Supabase)

New SQL appended to `supabase/schema.sql`, same style as the existing tables: RLS on, no policies, no grants to anon or authenticated, server writes with the service role only.

```sql
create table if not exists points_epochs (
  chain_id      integer not null,
  epoch         integer not null,
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  from_block    bigint,
  to_block      bigint,
  rules_version integer not null,
  status        text not null check (status in ('provisional','final')),
  events_hash   text,
  scores_hash   text,
  computed_at   timestamptz not null default now(),
  primary key (chain_id, epoch)
);

create table if not exists points_scores (
  chain_id      integer not null,
  epoch         integer not null,
  wallet        text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  points        integer not null check (points >= 0),
  track         text not null check (track in ('person','agent')),
  agent_share   numeric(4,3) not null default 0,
  breakdown     jsonb not null,           -- per category: count, usd, points
  flagged       boolean not null default false,   -- under review (cluster detector or a person), see 2.11
  primary key (chain_id, epoch, wallet)
);
create index on points_scores (chain_id, epoch, points desc);

create table if not exists agent_prepares (
  id            bigserial primary key,
  chain_id      integer not null,
  wallet        text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  surface       text not null check (surface in ('mcp','rest','a2a','chat')),
  tool          text not null check (char_length(tool) <= 60),
  to_address    text not null,
  calldata_hash text not null,
  at            timestamptz not null default now()
);
create index on agent_prepares (wallet, at);

alter table points_epochs  enable row level security;
alter table points_scores  enable row level security;
alter table agent_prepares enable row level security;
-- No policies: only the server (service role) reads or writes them.
```

All-time totals are a sum over `points_scores` for final epochs (a view or a query in the API, no separate table to drift). Raw events are not stored, only their hash and the breakdown (re-derivable from chain). `agent_prepares` is pruned after 30 days (it only needs to cover the 24-hour matching window plus the weekly run).

### 2.7 The job

- New route `web/app/api/points/run/route.ts`, same guard as the keeper (`cronAuthorized` with `CRON_SECRET`). Two Vercel crons in `web/vercel.json`:
  - `0 2 * * 1` : close the week that just ended (final). Both crons run the same catch-up path; `?run=` in vercel.json is only a label.
  - `0 3 * * *` : refresh the current week as `provisional` so the progress card is live.
- Idempotent: every write is an upsert on `(chain_id, epoch)` and `(chain_id, epoch, wallet)`. A `final` epoch is never rewritten (if a recompute differs, log and alert, do not overwrite). A provisional epoch is replaced by recompute.
- Missed weeks: the run reads the last final epoch from the table, then computes every closed epoch after it, oldest first, up to 4 per run and inside a time budget, and continues the next run. Nothing is lost because the input is chain logs, which stay available. A week where the site or cron was down is still scored, just later (the label "computed late" is not needed because the numbers are identical). A user who was inactive simply has no row. Missed paydays or skipped plan slots are not caught up, same as the product rule.
- Cursor and failure state go in `keeper_state` (`points:<chain>`, `points:vaults:<chain>`, and `points:progress:<chain>:<epoch>`, the events read so far). Running out of time is reported `partial`, not an error: progress is saved per segment and the next run continues, so a busy epoch finishes over several runs. Failures are retried with the same inputs.
- The epoch row write refuses to replace a final row, and an epoch stored with a different start time (a changed `POINTS_EPOCH0`) is refused, never overwritten. Epoch rows keep `inputs_hash` (rules version, exclusion list, epoch 0, streak inputs) next to the other two hashes.
- The verify script rebuilds the streak input from the 4 earlier stored epochs, compares with the code's own `RULES_VERSION`, and checks `inputs_hash`. Old rule sets are not kept: an epoch scored under another version cannot be verified with newer code.
- Runs per chain in `NETWORK_CONFIG` (testnet or mainnet, whichever the deployment serves). Never hard-code chain id or explorer (CLAUDE.md).

### 2.8 UI

Recommendation on XP: **keep XP and points as separate numbers but present them together on one page, "Points".** XP is a state score (what you hold and run right now, no database, lifetime level). Points are a weekly flow computed from history (needs the database). Merging the maths would break the rule "XP never disagrees with the portfolio" and tie levels to a database. So: `/xp` stays as the explainer, linked from the new page. Rename nothing, but fix the docs wording so "points" always means weekly points and "XP" always means level progress (`docs-site/src/pages/09-gamification.html` lines 9 to 10 currently say "points" for XP).

- **`/points` (new, in the app shell, nav entry "Points" under Explore):**
  - This week: your points so far (provisional, "updated daily"), a breakdown by category, the days left, how the cap works.
  - History: a table of past weeks (week, points, track, rank) and all-time total.
  - Leaderboard: top 50 for the last final week and all-time, a People tab and an Agents tab, your own row pinned. Shortened addresses only (`0x12ab...89cd`, copy button). Flagged wallets hidden. No names, no profile data (addresses are public on chain anyway).
  - A "Test" badge on every number while the chain is testnet, and a line "Test points do not carry over to mainnet."
  - Fixed copy block: "Points are a record of what you did on SaveEZ. They have no cash value, are not a token and are not a promise of one. They can change or end at any time. They are not a reason to invest." (No em dashes in the final copy.)
  - Honest empty state for a new wallet and for the first week ("Points start counting on Monday 00:00 UTC").
- **Portfolio (`web/components/app/progress-card.tsx`):** one small row under the XP bar: "This week: 87 points. Last week: 142" with a link to /points. Hidden if the database is not configured.
- **Motion and gamification:** follow DIRECTION-V3 section 9. No confetti on points. A number never animates in a way that hides it.
- Page works logged out for the leaderboard (public data), and shows "your row" when a wallet is connected. No sign-in required to read.

### 2.9 Agent API (read only)

- `GET /api/agent/points?address=0x...&chain=...` returns: `{address, chain, thisWeek:{epoch, points, provisional, track}, lastWeek, allTime, rank, rulesVersion, note}` where `note` repeats "No cash value, not a token." No signature needed, same as `get_progress`.
- `GET /api/agent/points/leaderboard?track=agent|person&epoch=...` top N.
- MCP tool `get_points` and A2A skill with the same schema. Register next to `get_progress` in `web/lib/server/agent/tools.ts` and add to `web/app/openapi.json/*`, `web/app/llms.txt`, `web/lib/server/agent/skills.ts`, `web/lib/server/agent/discovery.ts` and the `explain` topic list ("points"), so the discovery and surface tests stay green.
- It never prepares a transaction and never needs `attested`.
- Every `prepare_*` call additionally writes the `agent_prepares` row (fire and forget, never blocks or fails the request).

### 2.10 Jurisdiction and legal notes

- Points are records, so they do not change who may invest. The country check and attestation stay exactly as they are. A blocked wallet cannot buy, so it earns nothing new; its old rows stay.
- Never block exits and never reduce points for selling. Selling is a normal scored action.
- A weekly program that rewards trading activity in securities tokens can read as an inducement in some places. Keep the copy habit-based, keep the dollar part capped, do not advertise points on marketing pages that are shown to restricted countries, and ask the legal reviewer (already required before launch) to approve the copy and the "no promise of a token" line. If a token or airdrop is ever planned, that is a new decision and a new document, not an extension of this one.

### 2.11 Rules version 3: cluster detection and scaling (2 December 2026)

**Cluster detection** (`web/lib/points/cluster.ts`, thresholds in `rules.ts` as `CLUSTER`, `CLUSTER_RULES_VERSION = 1`). A pure function of data the job already has for the epoch: the decoded events, the gift records (sender and amount) and the payroll run employers. It runs inside `computeEpoch`, so the weekly job and `verify-points.mjs` produce the same flags. It never changes a score and never bans. It returns, per wallet, a flag with a reason such as `{"v":1,"hits":[{"rule":"value_ring","group":"9f2c...","size":5}]}` (`group` is the first 12 hex characters of the sha256 of the sorted member list).

What it can and cannot see. SaveEZ logs show gifts (sender to receiver, once opened) and payroll (employer to employee). They do NOT show where a wallet got its money from outside SaveEZ (a plain USDG or ETH transfer is not a SaveEZ event), so "funded by the same wallet" is visible only through gifts and payroll. Reading token transfers would need new log reads (open item).

| Rule | Fires when | Does not fire for |
| --- | --- | --- |
| `value_ring` | A loop of 3 or more wallets in the gift and payroll graph (A pays B, B pays C, C pays A), found as strongly connected components. | A swap between 2 wallets (a family, two co-founders). A business paying many people (a star, not a ring). |
| `gift_fan_out` | One sender whose gifts were opened by 10 or more wallets, at least 70% of which do nothing else on SaveEZ. The sender and those wallets are flagged. | 9 receivers, or receivers who also invest. |
| `gift_closed_group` | 6 or more connected wallets whose only activity is sending and opening gifts. | 5 wallets, or a group where any member invests. |
| `fingerprint_linked` | 3 or more wallets with the same person-driven actions (same kind, asset, exact USDG amount and same 5 minute window; at least 3 actions of at least 2 kinds each), at least 3 of them connected by gifts or payroll. | An identical fingerprint with no link. |
| `fingerprint_bulk` | 8 or more wallets with one identical fingerprint and no link. | 7 or fewer. |

Scheduled buys (`PlanExecuted`, recurring `Invested`) and limit fills are NOT part of a fingerprint, because the keeper runs many people's plans in one batch, so identical timing there says nothing. Excluded addresses (SaveEZ contracts, keeper, fee recipient) are never nodes. Only wallets that have a score row are flagged. Known limits: a business that pays employees who all claim and invest looks like a star, so it never flags; a sybil farm funded from outside SaveEZ and acting at different times is not seen.

**Review flow.** The job writes `flagged`, `flag_reason` and `flag_source = 'auto'`. A person reviews and decides with SQL (below), which sets `flag_source = 'human'`. After that the job never changes that row: the job leaves it out of its write, and a database trigger (`points_scores_keep_human_flag`) refuses an automatic update on a human decision. A new week's row for a wallet a person already decided inherits the decision (cleared stays cleared, kept stays kept). A flag set by the job is removed by the job when the evidence is gone (the next recompute of a provisional epoch). A final epoch's rows are written once, at the moment it becomes final.

```sql
-- Look at what is flagged and why (one chain, one epoch)
select wallet, points, flag_reason, flag_source from points_scores where chain_id = 46630 and epoch = 1 and flagged;
-- Clear a wallet (all its weeks on this chain). The job will never flag it again.
update points_scores set flagged = false, flag_source = 'human', flag_reason = '{"note":"reviewed, not a cluster"}' where chain_id = 46630 and wallet = '0x...lowercase...';
-- Keep a wallet hidden (all its weeks on this chain).
update points_scores set flagged = true, flag_source = 'human', flag_reason = '{"note":"reviewed, same person"}' where chain_id = 46630 and wallet = '0x...lowercase...';
```

(Updating all rows of a wallet also records the decision for future weeks, because the job reads the latest human row.)

What people see. The leaderboards leave flagged weeks out and show the plain note "Some wallets are left off this list while they are checked" (API: `hidden`, a count, never names). A person's own page says "Under review" in the rank column and explains that it is a routine check and not a finding; the points are still recorded; the flag reason is never shown or served. A flagged week is not in the all-time total (the `points_totals` view already skips flagged rows).

**Hashes.** The flags are an output of the same events that are already in `events_hash`, so they are reproducible. `inputs_hash` now also covers the cluster version and every threshold, so changing a number shows up in a verification. `points_epochs.flags_hash` is the hash of the detector output alone (never a reviewer's decisions); `verify-points.mjs` compares it when the stored epoch has one.

**Scaling above 200 vaults.** The vault events are always read by address. `lib/server/points/vault-logs.ts` sorts and de-duplicates the real vault list (from the factory's `VaultCreated` logs), cuts it into batches of 150 addresses (`POINTS_VAULT_BATCH`, 20 to 500), and reads each batch with the usual paging: bounded block windows (`POINTS_LOGS_CHUNK`), a refused range halved, a 429 waited out with growing pauses. Batches run one after the other, so request concurrency stays at the paging limit. Cost therefore grows with real vaults only, and a contract that copies a vault event is in no filter, so it cannot inflate a result page. The old behaviour above 200 vaults (filter by event only, drop foreign emitters afterwards) is gone. The result is identical to one unbatched query (tested with 1,000 fake vaults and 300 copycat emitters), so `events_hash` does not change.

**Why version 3.** Scoring is unchanged, but flags change the leaderboards and the all-time totals, so totals can change. What happens at the upgrade: provisional epochs recompute on the next run (they always do) and get flags; reading progress saved under version 2 is discarded; final epochs scored under version 2 are never rewritten, so they have no flags and cannot be verified with version 3 code (the verify script says so and exits 2). Run the schema statements below BEFORE the new code runs.

**Schema statements to run on production** (all idempotent, in this order; they are the last block of `supabase/schema.sql`):

```sql
alter table points_epochs add column if not exists flags_hash text;
alter table points_scores add column if not exists flag_reason jsonb;
alter table points_scores add column if not exists flag_source text check (flag_source in ('auto', 'human'));
update points_scores set flag_source = 'human' where flagged and flag_source is null;
create or replace function points_scores_keep_human_flag() returns trigger language plpgsql as $$
begin
  if old.flag_source = 'human' and new.flag_source is distinct from 'human' then
    new.flagged := old.flagged;
    new.flag_reason := old.flag_reason;
    new.flag_source := old.flag_source;
  end if;
  return new;
end;
$$;
drop trigger if exists points_scores_keep_human_flag on points_scores;
create trigger points_scores_keep_human_flag before update on points_scores for each row execute function points_scores_keep_human_flag();
```

The `update` line turns every flag set before this change (all were set by a person) into a protected human decision. Without it the job would treat them as its own and clear them.

Open items: token-transfer funding graph (needs new log reads); Markets buys through aggregators are still invisible; a payroll "farm" where one business pays many self-owned wallets that all claim and invest looks like a normal business; the thresholds are a first proposal to tune on real data; a legal reviewer should read the "under review" wording.

## 3. Implementation plan (file by file, new files preferred)

Contracts: none. No contract or fee change.

| # | File | What | Needs database |
| --- | --- | --- | --- |
| 1 | `web/lib/points/rules.ts` | Constants (bases, weights, caps, `MIN_USD`, `RULES_VERSION`), `dollarPoints` in integer maths | no |
| 2 | `web/lib/points/events.ts` | Event ABIs and decoding to a common `ScoredEvent` (address, category, usd, block, logIndex, tx hash). Uses `web/lib/abis.ts` | no |
| 3 | `web/lib/points/score.ts` | Pure `scoreEpoch`: dedupe, minimums, same-day and same-asset limits, wash rules, caps, bonuses, tracks | no |
| 4 | `web/lib/points/epoch.ts` | Epoch maths (Monday 00:00 UTC), block boundary search, canonical JSON and hashes | no |
| 5 | `web/lib/server/points/chain.ts` | Fetch logs in pages, vault to owner map, contract exclusion list | RPC only |
| 6 | `web/lib/server/points/store.ts` | Read and write `points_epochs`, `points_scores`, `agent_prepares` through `db()` (`web/lib/server/backend.ts`) | yes |
| 7 | `web/lib/server/points/run.ts` | The job: catch up missed epochs, final vs provisional, idempotent upsert, `keeper_state` cursor | yes |
| 8 | `web/app/api/points/run/route.ts` | Cron entry, `cronAuthorized` | yes |
| 9 | `web/app/api/points/route.ts` | Public read: one address, history, leaderboard (cached, rate limited like other routes) | yes |
| 10 | `web/app/api/agent/points/route.ts` and `web/lib/server/agent/tools.ts` | Agent REST, MCP and A2A read tool | yes |
| 11 | `web/lib/server/agent/prepare.ts` (small edit) | Write an `agent_prepares` row after a successful prepare | yes |
| 12 | `web/app/(app)/points/page.tsx`, `web/components/points/*` | Page, week card, history table, leaderboard, copy block | via API |
| 13 | `web/components/app/progress-card.tsx` (small edit), `web/components/shell.tsx` (nav entry) | One row on the portfolio and the nav link | via API |
| 14 | `web/scripts/points-verify.ts` | Recompute an epoch from an RPC and compare hashes | RPC only |
| 15 | `supabase/schema.sql` (append) | The three tables above with RLS on | yes |
| 16 | `web/vercel.json` | Two cron lines | no |
| 17 | `docs-site/src/pages/09-gamification.html`, `docs/AGENTS-API.md`, `docs/ADMIN.md`, `docs-site/src/pages/18-agents.html`, `web/app/llms.txt`, `CLAUDE.md` code map | Document points, fix "points" wording that means XP | no |
| 18 | `web/app/admin/*` (optional) | A small panel: last epoch status, flagged wallets, hash check | yes |

Tests required (Node test runner, pure modules first, no network):

- `rules.test.ts`: `dollarPoints` table, monotonic, $5 and $5,000 examples, cap at 300.
- `score.test.ts`: each activity scores as in the table; the minimum; same-asset same-day; five-action cap; self-gift, self-payroll, buy then sell inside 24 hours, borrow then repay inside one hour; contract addresses excluded; hard cap 1,000; consistency and streak bonus; track rule at 49% and 50% agent share; output order and hash are stable under shuffled input.
- `epoch.test.ts`: Monday boundaries across month, year and daylight-saving dates (UTC only); half-open edges; block search with a fake chain.
- `run.test.ts`: idempotent (run twice, same hashes, same rows); missed weeks catch up in order; a `final` epoch is never overwritten; provisional replaced; failure then retry.
- `points-api.test.ts`: read endpoint shape, no private data, `address` validation, agent route returns the "no cash value" note and never a transaction.
- A forge or fork test is not needed (no contract change). One fork or testnet check: run the job over a real testnet week and compare the totals with the Foundry event decoding.
- Existing `discovery.test.ts` and `surface.test.ts` must be updated for the new tool, route and docs entries.

What needs the database:

- Supabase is connected on production. Steps for the owner (PowerShell is not needed for this part): open the Supabase project, SQL editor, paste the appended block from `supabase/schema.sql`, run it. Confirm RLS is on for the three new tables (Table editor shows "RLS enabled").
- `CRON_SECRET` is already used by the keeper. Add no new secrets. Without the database, everything built in steps 1 to 4 and 14 works, and the page shows "Points are not available yet" instead of failing.
- Vercel plan: two more crons. The project already has 13, so check the plan's cron limit before adding.

## 4. Open questions for the owner

1. Is "points" what XP already shows (rename and promote), or a new weekly program on top (this design)? The design assumes both: XP stays, points are new.
2. Should testnet points count for anything on mainnet (for example an "early tester" badge only, no points)? Recommended: no carry-over of points, badge only.
3. Is a public leaderboard of addresses fine? Recommended yes (data is already public on chain), with a shortened address and no names.
4. Legal approval of the copy and the "no token" statement before mainnet.
5. Is there an agent registry or ERC-8004 deployment on Robinhood Chain to use for the agent label? None found in the repo.
6. Raw numbers (bases, weights, caps) are a first proposal. Run the job over a week of testnet data and tune before launch.
