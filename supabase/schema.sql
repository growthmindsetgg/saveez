-- SaveEZ account database (Supabase / Postgres).
-- Run this once in the Supabase SQL editor of your project.
--
-- What is stored here: names, team lists and attendance. No money and no keys.
-- Salaries, vaults and loans live on-chain and do not depend on this database.
--
-- Security: row level security is ON for every table and there are NO public policies.
-- The browser can never read or write these tables directly. Only the SaveEZ server
-- (using the service role key, kept secret in server environment variables) can, and it
-- checks a wallet signature before doing anything on a wallet's behalf.

create table if not exists profiles (
  wallet      text primary key check (wallet = lower(wallet) and wallet ~ '^0x[0-9a-f]{40}$'),
  username    text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  created_at  timestamptz not null default now()
);

-- Single-use sign-in codes (nonces). The server creates one for every sign-in attempt and
-- deletes it the moment it is used, so a captured signature cannot be sent again.
-- Unused codes expire after 10 minutes and are cleared out when new ones are made.
create table if not exists sign_in_nonces (
  nonce       text primary key check (nonce ~ '^[a-f0-9]{32}$'),
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
alter table sign_in_nonces enable row level security;

create table if not exists employees (
  employer_wallet  text not null check (employer_wallet = lower(employer_wallet)),
  employee_wallet  text not null check (employee_wallet = lower(employee_wallet) and employee_wallet ~ '^0x[0-9a-f]{40}$'),
  name             text not null check (char_length(name) between 1 and 80),
  role             text not null default '' check (char_length(role) <= 80),
  salary_usdc      numeric(18, 6) not null default 0 check (salary_usdc >= 0),
  created_at       timestamptz not null default now(),
  primary key (employer_wallet, employee_wallet)
);

create table if not exists attendance (
  employee_wallet  text not null check (employee_wallet = lower(employee_wallet)),
  day              date not null,
  checked_in_at    timestamptz not null default now(),
  primary key (employee_wallet, day)
);

create index if not exists attendance_day_idx on attendance (day);

alter table profiles   enable row level security;
alter table employees  enable row level security;
alter table attendance enable row level security;

-- ---------------------------------------------------------------------------
-- Account flow (anchor parts 2 to 6), added November 15, 2026.
-- Safe to run again: every statement checks before it changes anything.
-- ---------------------------------------------------------------------------

-- Every wallet gets a profile with a unique ID on first sign-in ("EZ-" plus 8 characters).
-- The name becomes optional.
alter table profiles alter column username drop not null;
alter table profiles add column if not exists uid text;
alter table profiles add column if not exists account_type text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_uid_key') then
    alter table profiles add constraint profiles_uid_key unique (uid);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_uid_format') then
    alter table profiles add constraint profiles_uid_format check (uid ~ '^EZ-[0-9A-Z]{8}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_account_type_check') then
    alter table profiles add constraint profiles_account_type_check
      check (account_type is null or account_type in ('individual', 'business'));
  end if;
end $$;

-- A business profile. One per owner wallet.
create table if not exists businesses (
  owner_wallet  text primary key check (owner_wallet = lower(owner_wallet) and owner_wallet ~ '^0x[0-9a-f]{40}$'),
  name          text not null check (char_length(name) between 2 and 60),
  description   text not null default '' check (char_length(description) <= 400),
  created_at    timestamptz not null default now()
);
alter table businesses enable row level security;

-- Being on a team is an invitation until the person accepts it.
-- The business can pay an invited person (that happens on-chain and needs no consent),
-- but it only sees that person's attendance after they accept.
alter table employees add column if not exists status text not null default 'invited';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'employees_status_check') then
    alter table employees add constraint employees_status_check check (status in ('invited', 'accepted'));
  end if;
end $$;
create index if not exists employees_employee_idx on employees (employee_wallet);

-- Rate limiting for the API routes. One row per (key, window): the key is a route group plus a
-- keyed hash of the visitor's address (the address itself is never stored). The server calls
-- rate_limit_hit for each request; old windows are cleared out now and then.
create table if not exists rate_limits (
  key           text not null check (char_length(key) <= 80),
  window_start  timestamptz not null,
  hits          integer not null default 0,
  primary key (key, window_start)
);
alter table rate_limits enable row level security;

create or replace function rate_limit_hit(p_key text, p_window_seconds integer)
returns integer
language plpgsql
set search_path = public
as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n integer;
begin
  insert into rate_limits (key, window_start, hits) values (p_key, w, 1)
  on conflict (key, window_start) do update set hits = rate_limits.hits + 1
  returning hits into n;
  if random() < 0.01 then
    delete from rate_limits where window_start < now() - interval '1 day';
  end if;
  return n;
end;
$$;

-- Only the server (service role) may call it. The browser's public key cannot.
revoke all on function rate_limit_hit(text, integer) from public, anon, authenticated;
grant execute on function rate_limit_hit(text, integer) to service_role;

-- Daily spending ceiling for the chat assistant (web/lib/server/chat-budget.ts, audit W-03).
-- Same table as the rate limits: the key is "spend:<scope>:<keyed hash>" and `hits` holds
-- micro-dollars (1 USD = 1,000,000) reserved or spent in the window. spend_add adds an amount
-- (negative to give back a reservation) in one statement and returns the new total, so parallel
-- requests cannot all slip under the ceiling. Until this function exists the chat answers
-- "paused" in production (the ceiling fails closed).
create or replace function spend_add(p_key text, p_window_seconds integer, p_amount integer)
returns integer
language plpgsql
set search_path = public
as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n integer;
begin
  insert into rate_limits (key, window_start, hits) values (p_key, w, p_amount)
  on conflict (key, window_start) do update set hits = rate_limits.hits + p_amount
  returning hits into n;
  return n;
end;
$$;
revoke all on function spend_add(text, integer, integer) from public, anon, authenticated;
grant execute on function spend_add(text, integer, integer) to service_role;

-- Server-side sign-out (audit W-08): the session cookie carries this number, and signing out
-- (or "sign out everywhere") raises it, so every older cookie for that wallet stops working.
alter table profiles add column if not exists session_version integer not null default 0;

-- Trigger bot fairness (audit W-02): where each step starts next run, and targets whose
-- simulation keeps failing, so they are skipped for a while instead of using up every run.
create table if not exists keeper_state (
  key         text primary key check (char_length(key) <= 120),
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);
alter table keeper_state enable row level security;
-- No policies: only the server (service role) reads or writes it.

-- Recurring buys the trigger bot should run (web/app/api/keeper). A row is only a reminder: the
-- bot re-reads the plan on the blockchain before every buy, and drops rows whose plan was cancelled.
create table if not exists recurring_plans (
  wallet      text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  asset       text not null check (asset ~ '^0x[0-9a-f]{40}$'),
  created_at  timestamptz not null default now(),
  primary key (wallet, asset)
);
alter table recurring_plans enable row level security;
-- No policies: only the server (service role) reads or writes it.

-- ---------------------------------------------------------------------------------------------
-- Research (Themes layer engine, spec in docs/research/SPEC.md, setup in docs/research/SETUP.md).
-- Market research is general information the server writes: a daily note per asset (internal
-- while testing) and a Monday weekly report (the product). Portfolios and plans belong to one
-- wallet. RLS on and no policies, like every table above: only the server (service role) reads or
-- writes.
-- ---------------------------------------------------------------------------------------------

-- One row per engine run. A failed or over-budget run writes nothing else, so the last good
-- note or report stays live. Model ids, prompt version and data hash make each run reproducible.
create table if not exists research_runs (
  run_id       text primary key,
  kind         text not null check (kind in ('daily', 'weekly')),
  run_date     date not null,
  status       text not null check (status in ('running', 'ok', 'failed', 'aborted-cost')),
  cost_usd     numeric(10, 4) not null default 0,
  models       jsonb,
  prompt_version text,
  data_hash    text,
  detail       text,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
alter table research_runs enable row level security;
-- Reproducibility: the input data each run used and the raw model output of every call. cost_usd is
-- written before every model call (spend reserved so far), so a run killed mid-call still counts.
alter table research_runs add column if not exists inputs jsonb;
alter table research_runs add column if not exists outputs jsonb;

-- Daily note per asset (ResearchNote in web/lib/research/types.ts). Internal while testing: the
-- team's reviewers check it before anyone else sees it. Kept forever for the track record.
create table if not exists research_notes (
  run_date   date not null,
  asset_id   text not null check (asset_id ~ '^m[A-Za-z]{2,10}$'),
  run_id     text not null references research_runs(run_id),
  view       text not null check (view in ('accumulate', 'hold', 'reduce', 'avoid-new-buys')),
  note       jsonb not null,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (run_date, asset_id)
);
alter table research_notes enable row level security;

-- Market overview per trading day (MarketOverview).
create table if not exists research_market (
  run_date   date primary key,
  run_id     text not null references research_runs(run_id),
  overview   jsonb not null,
  created_at timestamptz not null default now()
);
alter table research_market enable row level security;

-- Monday weekly report (WeeklyReport). Not shown to anyone but the reviewers until published.
create table if not exists research_weekly (
  week_of      date primary key,
  run_id       text not null references research_runs(run_id),
  beta         boolean not null default true,
  approved     boolean not null default false,
  published_at timestamptz,
  reviewed_by  text,
  body         jsonb not null,
  created_at   timestamptz not null default now()
);
alter table research_weekly enable row level security;

-- One asset's part of the weekly report (WeeklyAssetSection plus review counts). The weekly run
-- researches one asset per call (Vercel time limit) and keeps the result here until the final call
-- writes research_weekly. A failed section is tried once more (attempts).
create table if not exists research_weekly_sections (
  week_of     date not null,
  asset_id    text not null check (asset_id ~ '^m[A-Za-z]{2,10}$'),
  run_id      text not null references research_runs(run_id),
  failed      boolean not null,
  attempts    integer not null default 1 check (attempts >= 1),
  cost_usd    numeric(10, 4) not null default 0,
  result      jsonb not null,
  updated_at  timestamptz not null default now(),
  primary key (week_of, asset_id)
);
alter table research_weekly_sections enable row level security;

-- Score of each daily note (DailyScore), filled in after 1 and 5 trading days, plus a human grade.
create table if not exists research_scores (
  run_date    date not null,
  asset_id    text not null check (asset_id ~ '^m[A-Za-z]{2,10}$'),
  score       jsonb not null,
  human_grade integer check (human_grade between 1 and 5),
  graded_by   text,
  updated_at  timestamptz not null default now(),
  primary key (run_date, asset_id)
);
alter table research_scores enable row level security;

-- Holdings typed in by hand (PortfolioInput). Vault holdings are read from the chain each time
-- and never stored here.
create table if not exists research_portfolios (
  wallet      text primary key check (wallet ~ '^0x[0-9a-f]{40}$'),
  input       jsonb not null,
  updated_at  timestamptz not null default now()
);
alter table research_portfolios enable row level security;

-- Plan and weekly report credits per wallet (Entitlement). Testnet only: payments are test USDC on
-- Base Sepolia, and the paywall stays off until the quality bar and a legal check are done.
create table if not exists research_entitlements (
  wallet          text primary key check (wallet ~ '^0x[0-9a-f]{40}$'),
  plan            text not null default 'free' check (plan in ('free', 'weekly-single', 'monthly')),
  valid_until     timestamptz,
  weekly_credits  integer not null default 0 check (weekly_credits >= 0),
  unlocked_weeks  date[] not null default '{}',
  updated_at      timestamptz not null default now()
);
alter table research_entitlements enable row level security;

-- Each payment transaction is accepted once (the primary key stops a replayed hash).
create table if not exists research_payments (
  tx_hash      text primary key check (tx_hash ~ '^0x[0-9a-f]{64}$'),
  wallet       text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  chain_id     integer not null,
  amount_usdc  numeric(18, 6) not null check (amount_usdc > 0),
  purpose      text not null check (purpose in ('weekly-single', 'monthly')),
  verified_at  timestamptz not null default now()
);
alter table research_payments enable row level security;

-- Store a research payment AND grant what it bought in one transaction: either
-- both happen or neither does. The grant itself is worked out in code (web/lib/research/access);
-- this function only writes it if the entitlement row is unchanged since it was read
-- (updated_at is the row version). Returns 'stored', 'duplicate' (hash used before) or 'clash'
-- (the row changed meanwhile: nothing written, the caller reads again and retries).
create or replace function research_record_payment(
  p_tx_hash text, p_wallet text, p_chain_id integer, p_amount_usdc numeric, p_purpose text,
  p_prev_updated_at timestamptz, p_plan text, p_valid_until timestamptz,
  p_weekly_credits integer, p_unlocked_weeks date[], p_updated_at timestamptz
) returns text
language plpgsql
set search_path = public
as $$
declare
  n integer;
begin
  if exists (select 1 from research_payments where tx_hash = p_tx_hash) then
    return 'duplicate';
  end if;
  if p_prev_updated_at is null then
    insert into research_entitlements (wallet, plan, valid_until, weekly_credits, unlocked_weeks, updated_at)
    values (p_wallet, p_plan, p_valid_until, p_weekly_credits, p_unlocked_weeks, p_updated_at)
    on conflict (wallet) do nothing;
  else
    update research_entitlements
       set plan = p_plan, valid_until = p_valid_until, weekly_credits = p_weekly_credits,
           unlocked_weeks = p_unlocked_weeks, updated_at = p_updated_at
     where wallet = p_wallet and updated_at = p_prev_updated_at;
  end if;
  get diagnostics n = row_count;
  if n <> 1 then
    return 'clash';
  end if;
  insert into research_payments (tx_hash, wallet, chain_id, amount_usdc, purpose)
  values (p_tx_hash, p_wallet, p_chain_id, p_amount_usdc, p_purpose);
  return 'stored';
exception when unique_violation then
  -- A parallel request stored the same hash first. The block is rolled back, grant included.
  return 'duplicate';
end;
$$;
revoke all on function research_record_payment(text, text, integer, numeric, text, timestamptz, text, timestamptz, integer, date[], timestamptz) from public, anon, authenticated;
grant execute on function research_record_payment(text, text, integer, numeric, text, timestamptz, text, timestamptz, integer, date[], timestamptz) to service_role;
-- No policies on any research table: only the server (service role) reads or writes them.

-- On-chain price history read after the checked-in backfill file (web/lib/research/data/onchain.ts):
-- one row per asset, merged by each run, so stock prices and volume stay fresh with no redeploy.
-- Server only (service role); the reader falls back to the backfill file when this table is missing.
create table if not exists research_onchain_tail (
  asset_id    text primary key check (asset_id ~ '^m[A-Za-z]{2,10}$'),
  state       jsonb not null,
  updated_at  timestamptz not null default now()
);
alter table research_onchain_tail enable row level security;


-- Gift box messages (src/GiftBox.sol, docs/features/CHAT-AND-GIFTS.md section 2). Only the optional
-- note a sender adds; the gift itself, its amount, mix and status live on the chain, which is the
-- truth. The server writes a row only after reading the gift on the chain and checking that the
-- signed-in wallet is its sender, and takes sender and recipient from the chain. Only the sender
-- and the recipient can read it. Server only (service role): RLS on and no policies.
create table if not exists gifts (
  gift_id     bigint primary key check (gift_id > 0),
  sender      text not null check (sender ~ '^0x[0-9a-f]{40}$'),
  recipient   text not null check (recipient ~ '^0x[0-9a-f]{40}$'),
  message     text not null check (char_length(message) between 1 and 140),
  created_at  timestamptz not null default now()
);
create index if not exists gifts_recipient_idx on gifts (recipient);
create index if not exists gifts_sender_idx on gifts (sender);
alter table gifts enable row level security;
-- No policies: only the server (service role) reads or writes it.

-- ---------------------------------------------------------------------------------------------
-- Business registration (December 1, 2026). Safe to run again: every statement checks first.
-- A business profile can also say its website, industry, team size and preferred payday rhythm.
-- All optional for older rows. The allowed values match web/lib/business.ts (a unit test keeps
-- them equal). The website is https only; today only the owner sees it (it is not sent to team members).
-- ---------------------------------------------------------------------------------------------
alter table businesses add column if not exists website     text;
alter table businesses add column if not exists industry    text;
alter table businesses add column if not exists team_size   text;
alter table businesses add column if not exists pay_rhythm  text;
alter table businesses add column if not exists updated_at  timestamptz not null default now();

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'businesses_website_check') then
    alter table businesses add constraint businesses_website_check
      check (website is null or (char_length(website) <= 200 and website ~ '^https://[a-z0-9.-]+\.[a-z0-9-]+(/[^[:space:]]*)?$'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'businesses_industry_check') then
    alter table businesses add constraint businesses_industry_check
      check (industry is null or industry in ('software', 'design', 'retail', 'food', 'health', 'education', 'finance', 'construction', 'media', 'services', 'nonprofit', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'businesses_team_size_check') then
    alter table businesses add constraint businesses_team_size_check
      check (team_size is null or team_size in ('1', '2-5', '6-20', '21-50', '51-200', '201+'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'businesses_pay_rhythm_check') then
    alter table businesses add constraint businesses_pay_rhythm_check
      check (pay_rhythm is null or pay_rhythm in ('weekly', 'biweekly', 'monthly', 'undecided'));
  end if;
end $$;

-- Country of registration (December 2, 2026). Safe to run again. An ISO 3166-1 alpha-2 code in upper
-- case ("DE"), checked against the full list in web/lib/business.ts by /api/business; null for
-- profiles saved before it was asked. Only the owner sees it (it is not in the public lookup).
alter table businesses add column if not exists country text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'businesses_country_check') then
    alter table businesses add constraint businesses_country_check
      check (country is null or country ~ '^[A-Z]{2}$');
  end if;
end $$;

-- Keep updated_at current on every change.
create or replace function businesses_touch() returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists businesses_touch on businesses;
create trigger businesses_touch before update on businesses for each row execute function businesses_touch();
-- No policies: only the server (service role) reads or writes businesses, like every table above.

-- ---------------------------------------------------------------------------------------------------
-- Weekly points (December 2, 2026; docs/POINTS-PROGRAM.md). Safe to run again. Points are a record of
-- what a wallet did on SaveEZ: no cash value, not a token, not a promise of one. They are worked out by
-- web/app/api/cron/points from SaveEZ contract events (public chain data) and written only by the server
-- (service role). Epochs run Monday 00:00 UTC to the next Monday 00:00 UTC, numbered per chain id.
-- ---------------------------------------------------------------------------------------------------

-- One row per chain and epoch. `final` rows are never rewritten by the job; `provisional` rows are the
-- running week (refreshed daily) or a closed week the chain has not finalised yet. The hashes let anyone
-- recompute the epoch from the chain (web/scripts/verify-points.mjs).
create table if not exists points_epochs (
  chain_id      integer not null,
  epoch         integer not null check (epoch >= 0),
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  from_block    bigint,
  to_block      bigint,
  rules_version integer not null,
  status        text not null check (status in ('provisional', 'final')),
  events_hash   text,
  scores_hash   text,
  computed_at   timestamptz not null default now(),
  primary key (chain_id, epoch)
);

-- One row per chain, epoch and wallet. `breakdown` is the per-category count, USDG amount and points plus
-- the bonuses. `flagged` hides a wallet's week from the public leaderboards and the all-time total while it is
-- under review. It is set by the weekly job's cluster detector (flag_source 'auto', with a machine-readable
-- flag_reason) or by a person (flag_source 'human'). The job never overwrites a 'human' decision (a trigger
-- below enforces it). Nothing is ever banned and `points` is never changed by a flag. `track` and
-- `agent_share` come from the agent prepare log below and never change `points`.
create table if not exists points_scores (
  chain_id      integer not null,
  epoch         integer not null check (epoch >= 0),
  wallet        text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  points        integer not null check (points >= 0),
  track         text not null check (track in ('person', 'agent')),
  agent_share   numeric(4, 3) not null default 0 check (agent_share >= 0 and agent_share <= 1),
  breakdown     jsonb not null,
  flagged       boolean not null default false,
  primary key (chain_id, epoch, wallet)
);
create index if not exists points_scores_rank_idx on points_scores (chain_id, epoch, points desc);
create index if not exists points_scores_wallet_idx on points_scores (chain_id, wallet, epoch desc);

-- What the agent API prepared, for the person or agent track label only (calldata is never stored, only
-- its hash). Pruned by the job after 30 days.
create table if not exists agent_prepares (
  id            bigserial primary key,
  chain_id      integer not null,
  wallet        text not null check (wallet ~ '^0x[0-9a-f]{40}$'),
  surface       text not null check (surface in ('mcp', 'rest', 'a2a', 'chat')),
  tool          text not null check (char_length(tool) <= 60),
  to_address    text not null check (to_address ~ '^0x[0-9a-f]{40}$'),
  calldata_hash text not null check (char_length(calldata_hash) <= 80),
  at            timestamptz not null default now()
);
create index if not exists agent_prepares_wallet_idx on agent_prepares (wallet, at);
create index if not exists agent_prepares_chain_at_idx on agent_prepares (chain_id, at);

alter table points_epochs  enable row level security;
alter table points_scores  enable row level security;
alter table agent_prepares enable row level security;
-- No policies: only the server (service role) reads or writes these tables, like every table above.

-- All-time totals over final epochs, per chain, wallet and track (no second table to drift). The view runs
-- with the caller's rights (security_invoker), so row level security above still applies, and nobody but
-- the service role can read it.
create or replace view points_totals with (security_invoker = true) as
  select s.chain_id, s.wallet, s.track, sum(s.points)::integer as points, count(*)::integer as weeks
  from points_scores s
  join points_epochs e on e.chain_id = s.chain_id and e.epoch = s.epoch
  where e.status = 'final' and not s.flagged
  group by s.chain_id, s.wallet, s.track;
revoke all on points_totals from anon, authenticated;

-- Points round 2 (December 2, 2026). Safe to run again. The hash of the settings an epoch was scored with
-- (rules version, exclusion list, epoch 0, streak inputs), so a verifier can check them too.
alter table points_epochs add column if not exists inputs_hash text;

-- Points round 3 (December 2, 2026): cluster detection. Safe to run again, in this order.
-- The hash of the flags the detector set (a reviewer's decisions are not in it), for the verify script.
alter table points_epochs add column if not exists flags_hash text;
-- Why a week is flagged (machine readable, for a person to review) and who set the flag.
alter table points_scores add column if not exists flag_reason jsonb;
alter table points_scores add column if not exists flag_source text check (flag_source in ('auto', 'human'));
-- Flags set before this change were all set by a person: keep them as human decisions.
update points_scores set flag_source = 'human' where flagged and flag_source is null;
-- The job may flag and unflag its own ('auto') flags but never changes a person's decision: if an update
-- comes from the job (flag_source not 'human') on a row a person decided, the old flag columns are kept.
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

-- Rewards hub (December 2, 2026). Safe to run again. One row per network, wallet and badge the wallet has
-- claimed: an off-chain acknowledgement only. No token, no money, no XP. Whether a badge is earned is worked
-- out from the chain in the app (web/lib/game.ts), so a row here never makes an unearned badge show as earned.
-- Written only by the server (POST /api/rewards/claims, wallet sign-in required) with an insert that ignores
-- duplicates, so the first claimed_at is kept. Keyed by chain_id so test-money claims never show on mainnet.
create table if not exists badge_claims (
  chain_id    integer not null,
  wallet      text not null check (wallet = lower(wallet) and wallet ~ '^0x[0-9a-f]{40}$'),
  badge_id    text not null check (badge_id ~ '^[a-z0-9-]{1,40}$'),
  claimed_at  timestamptz not null default now(),
  primary key (chain_id, wallet, badge_id)
);
alter table badge_claims enable row level security;
revoke all on badge_claims from anon, authenticated;
-- No policies: only the server (service role) reads or writes it, like every table above.
