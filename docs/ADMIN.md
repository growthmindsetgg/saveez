# Admin portal and analytics

A private page at `/admin` with privacy-respecting usage numbers: visits, wallets, agents and
actions, for today, for all time, and as a 30-day chart. It is reached from a small dot in the site
footer. It is not in the sitemap, robots.txt, llms.txt or any agent discovery file, and every admin
page and API answer carries `X-Robots-Tag: noindex` and `Cache-Control: no-store`.

## Set it up in Vercel

Open the project in Vercel, then Settings > Environment Variables. Add these for **Production**
(and Preview if you want admin there too):

| Name | What to put | Needed |
|---|---|---|
| `ADMIN_PASSWORD_HASH` | The line printed by the hash script below. Never the password itself. | Yes. Without it `/admin` says "Admin is not configured" and refuses every login. |
| `ADMIN_SESSION_SECRET` | A random string of at least 32 characters. | Yes in production. Without it logins are refused. |
| `ANALYTICS_SALT` | Another random string, at least 16 characters, different from the secret above. | Yes for unique counts. Without it only page views and requests are counted. |
| Upstash Redis | Vercel > Storage > Upstash (Redis). The integration adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`; `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` work too. | Strongly recommended. Without it numbers live in server memory, reset on each deploy and can be incomplete (the dashboard warns). Login rate limits also become per server instance. |

Make the password hash on your own computer (PowerShell):

```powershell
cd C:\SaveEz\web
node scripts/hash-admin-password.mjs
```

Type the password twice (nothing shows while you type) and copy the printed `scrypt:...` line into
`ADMIN_PASSWORD_HASH`. Use at least 12 characters. The script never takes the password as a command
argument, so it stays out of your shell history.

Make the two random strings (PowerShell):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Run it twice: one value for `ADMIN_SESSION_SECRET`, one for `ANALYTICS_SALT`. Then redeploy.

For local testing, the same names can go in `web/.env.local`. The hash uses `:` as separator on
purpose: Next's `.env` loader expands `$`, so a `$`-separated line would break there.

- Change the password: make a new hash and replace `ADMIN_PASSWORD_HASH`. Every open admin session
  ends.
- Sign everyone out: change `ADMIN_SESSION_SECRET`.
- Do not change `ANALYTICS_SALT` casually: wallets seen before would count as new again.

## Signing in

- `POST /api/admin/login` (the form on `/admin`). Same-origin only.
- 5 attempts per 15 minutes per address, then locked for 1 hour; at most 100 attempts per 15 minutes
  for everyone together (only attempts that passed the per-address check count). Counted in Redis when it is connected. If the counter cannot be reached the
  login is refused, never allowed.
- The password is checked with scrypt (salted, constant-time compare). No hints are ever shown.
- The session is a signed cookie: HttpOnly, Secure, SameSite=Strict, 12 hours, sent only to `/admin`
  and `/api/admin`. Sign out (`POST /api/admin/logout`) also blocks that cookie on the server.

## What is counted

Counting happens in `web/proxy.ts` (by path and headers, after the response is sent, so it never
slows a request) and in a small browser beacon (`POST /api/track`) for things the server cannot see.
The admin area itself is never counted.

| Area | Today and total |
|---|---|
| Visits | Human page views (full page loads, plus in-app navigations from the beacon) and unique visitors. Prefetches are not views. |
| Bots | Crawlers and scripts (common bot user agents), counted apart from humans, with their product name. |
| Users | Wallets that connected (beacon), unique wallets, new vs returning today, all-time unique wallets. |
| Agents | Requests to `/mcp`, `/a2a`, `/api/agent/*`, `/llms.txt`, `/llms-full.txt`, `/openapi.json`, `/.well-known/*` and pages asked for as markdown, split into MCP, REST, A2A and discovery, plus unique agent clients and their product names. |
| Usage | Chat messages, Markets views, transactions prepared (app, chat, agent) and confirmed (app and chat, when the browser saw the receipt). |
| Top lists | Pages (as route templates such as `/markets/[ticker]`), agent and bot product names. |

Good to know:

- Counts from the server are requests, not successes. An agent prepare request the route then
  refuses still counts as prepared.
- All-time visitors and agent clients are shown as "visitor-days" and "client-days": the sum of
  each day's uniques, because the ids change every day (see Privacy).
- "New today" for wallets is exact (a stored keyed hash); daily unique counts use HyperLogLog and can
  be off by about 1%.
- MCP and A2A tool names are inside the request body, which the proxy never reads. Prepared actions
  over MCP and A2A are counted when the agent code calls `trackAgentToolCall` (see below).
- No limit-order feature exists yet; its row stays at zero until one does.
- Daily numbers are kept 400 days. Days are UTC.

## Privacy

- No IP address, wallet address or human user agent is ever stored in the clear.
- Visitors and agent clients: a keyed hash (HMAC with `ANALYTICS_SALT`) of address and user agent,
  with a key that changes every day, added only to a daily HyperLogLog, a counter that cannot list
  what it counted. Days cannot be linked to each other.
- Wallets: a keyed hash of the address (stable, so returning wallets can be told apart). Without the
  salt it cannot be matched to an address.
- Do Not Track and Global Privacy Control are respected: the page view or connect is counted, but no
  unique id is made.
- Agents and bots are software, so a short product name from their user agent is kept (for example
  `ClaudeBot/1.0`); anything that looks like an email address or URL is dropped.
- The dashboard shows only counts and those labels. It never shows a hash, an id or a raw value.

## For engineers

- Code: `web/lib/server/analytics/` (store, classification, hashing, recording, reading, login,
  beacon route), `web/app/admin/`, `web/app/api/admin/`, `web/app/api/track/`.
- Mount points: `<AdminDot />` (`web/components/admin-dot.tsx`) in the footer;
  `<AnalyticsBeacon />` (`web/components/analytics-beacon.tsx`) once inside the wagmi provider.
- App transactions: call `trackEvent({ event: "tx_prepared", action })` before asking the wallet and
  `trackEvent({ event: "tx_confirmed", action })` after a successful receipt. `actionOfCalls(calls)`
  turns a list of contract calls into an action.
- MCP and A2A: call `trackAgentToolCall(tool, "mcp" | "a2a")` (`web/lib/server/analytics/record.ts`)
  after a known tool name is validated. REST is already counted by the proxy.
- Tests: `web/lib/server/analytics/*.test.ts` (`npm test`).
