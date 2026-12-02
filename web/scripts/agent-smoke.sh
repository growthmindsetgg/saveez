#!/usr/bin/env bash
# SaveEZ agent surface smoke test: what a cold-start AI agent does, end to end, with curl only.
#
#   bash scripts/agent-smoke.sh                         # http://localhost:3000
#   bash scripts/agent-smoke.sh https://your-domain.com # production
#
# Network: Robinhood Chain (chain id 4663); every amount is in USDG; tickers are plain Robinhood
# symbols (AAPL, NVDA, SPY). Needs curl and node (node only parses JSON). Read-only on the chain: it
# asks for UNSIGNED transactions and checks them, and NEVER signs, broadcasts, or calls
# /api/keeper/register. About 18 prepare calls, under the 20-a-minute limit; a 429 is retried once
# after Retry-After.
#
# Before launch (GET /api/agent says contractsDeployed: false) the transaction tools must answer
# HTTP 422 with code "not_deployed" and the clear message, while market data, discovery and input
# validation work as usual. After launch the same script checks the prepared transactions instead.
#
# A request from a blocked country gets 451 on prepare_*; set SMOKE_EXPECT_GEO_BLOCK=1 when running
# against a deployment that sees this machine as blocked (for example GEO_TEST_COUNTRY=US under next dev).
# Exit code: 0 when every check passes, 1 otherwise.

set -u
# Git Bash on Windows rewrites arguments that look like paths ("/a2a"); turn that off. No effect elsewhere.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL="*"
BASE="${1:-http://localhost:3000}"
BASE="${BASE%/}"
WALLET="0x000000000000000000000000000000000000dEaD"
SAMPLE="0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"
CHAIN=4663
NOT_DEPLOYED_MSG="SaveEZ contracts are not deployed on Robinhood Chain yet; market data tools work"
GEO_BLOCK="${SMOKE_EXPECT_GEO_BLOCK:-0}"

command -v curl >/dev/null || { echo "curl is required"; exit 2; }
command -v node >/dev/null || { echo "node is required"; exit 2; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# With path rewriting off, give Windows-native tools (curl.exe) a path they understand.
command -v cygpath >/dev/null && TMP="$(cygpath -m "$TMP")"
PASS=0
FAIL=0
FAILED=()

ok() { PASS=$((PASS + 1)); printf '  ok    %s\n' "$1"; }
bad() { FAIL=$((FAIL + 1)); FAILED+=("$1"); printf '  FAIL  %s\n' "$1"; }

# js NAME EXPR: evaluates EXPR with `d` = the JSON body saved under NAME. Passes when truthy.
js() {
  node -e '
    let raw = require("fs").readFileSync(0, "utf8");
    let d; try { d = JSON.parse(raw); } catch { d = undefined; }
    const src = process.argv[1];
    let r; try { r = new Function("d", /return/.test(src) ? src : "return (" + src + ")")(d); } catch (e) { r = false; }
    process.exit(r ? 0 : 1);
  ' "$2" < "$TMP/$1.body"
}
# show NAME EXPR: prints EXPR evaluated against NAME (for the log).
show() {
  node -e '
    let d; try { d = JSON.parse(require("fs").readFileSync(0, "utf8")); } catch { d = undefined; }
    let r; try { r = new Function("d", "return (" + process.argv[1] + ")")(d); } catch (e) { r = "(n/a)"; }
    console.log("        " + String(typeof r === "string" ? r : JSON.stringify(r)).slice(0, 300));
  ' "$2" < "$TMP/$1.body"
}
check() { if js "$1" "$3"; then ok "$2"; else bad "$2"; fi; }
status_is() { if [ "$(cat "$TMP/$1.status")" = "$2" ]; then ok "$1: HTTP $2"; else bad "$1: HTTP $(cat "$TMP/$1.status"), expected $2"; fi; }
# contains NAME DESC TEXT: the body of NAME contains TEXT (case-insensitive).
contains() {
  if node -e 'process.exit(require("fs").readFileSync(0, "utf8").toLowerCase().includes(process.argv[1].toLowerCase()) ? 0 : 1)' "$3" < "$TMP/$1.body"; then ok "$2"; else bad "$2"; fi
}
# lacks NAME DESC TEXT: the body of NAME does not contain TEXT (case-sensitive).
lacks() {
  if node -e 'process.exit(require("fs").readFileSync(0, "utf8").includes(process.argv[1]) ? 1 : 0)' "$3" < "$TMP/$1.body"; then ok "$2"; else bad "$2"; fi
}

# req NAME METHOD PATH [BODY] [extra curl args...]: saves body, status and headers. Retries a 429 once.
req() {
  local name="$1" method="$2" path="$3" body="${4:-}"
  shift 4 2>/dev/null || shift $#
  local args=(-s -o "$TMP/$name.body" -D "$TMP/$name.headers" -w '%{http_code}' -X "$method" "$@")
  [ -n "$body" ] && args+=(-H "Content-Type: application/json" --data-binary "$body")
  local code
  code="$(curl "${args[@]}" "$BASE$path")"
  if [ "$code" = "429" ]; then
    local wait
    wait="$(node -e 'const m = /^retry-after:\s*(\d+)/im.exec(require("fs").readFileSync(0, "utf8")); console.log(m ? m[1] : "")' < "$TMP/$name.headers")"
    echo "        (rate limited, waiting ${wait:-30}s)"
    sleep "${wait:-30}"
    code="$(curl "${args[@]}" "$BASE$path")"
  fi
  echo "$code" > "$TMP/$name.status"
}
get() { req "$1" GET "$2" "" "${@:3}"; }
post() { req "$1" POST "$2" "$3" "${@:4}"; }
mcp() { post "$1" /mcp "$2" -H "Accept: application/json, text/event-stream"; }

# prepared NAME DESC [EXTRA-EXPR]: after launch, NAME holds prepared steps on chain 4663 (plus EXTRA);
# before launch, a 422 with code not_deployed and the clear message; from a blocked country, a 451.
prepared() {
  local name="$1" desc="$2" extra="${3:-true}"
  if [ "$GEO_BLOCK" = "1" ]; then
    status_is "$name" 451
    check "$name" "$desc: refused for the jurisdiction" 'd.ok === false && d.code === "restricted_jurisdiction" && d.availableNow.includes("get_quote")'
  elif [ "$DEPLOYED" = "true" ]; then
    status_is "$name" 200
    check "$name" "$desc" "d.ok === true && d.network.chainId === $CHAIN && d.steps.length > 0 && d.steps.every(s => s.chainId === $CHAIN) && ($extra)"
    if ! js "$name" 'd.ok'; then show "$name" 'd.error + " " + (d.hint || "")'; fi
  else
    status_is "$name" 422
    check "$name" "$desc: before launch, not_deployed with the clear message" "d.ok === false && d.code === 'not_deployed' && d.network.chainId === $CHAIN && d.error.startsWith('$NOT_DEPLOYED_MSG') && d.availableNow.includes('get_quote') && !d.steps"
  fi
}

echo "SaveEZ agent smoke test against $BASE"

echo
echo "a. Discovery: what can SaveEZ do and how do I use it?"
get robots /robots.txt
status_is robots 200
contains robots "robots.txt names llms.txt" "/llms.txt"
contains robots "robots.txt names the sitemap" "Sitemap:"
get sitemap /sitemap.xml
contains sitemap "sitemap lists /agents" "/agents"
contains sitemap "sitemap lists /xp" "/xp"
get tools /api/agent
check tools "GET /api/agent lists 14 tools, each with an example" 'd.tools.length === 14 && d.tools.every(t => t.example && t.description.startsWith("Use "))'
check tools "GET /api/agent is for Robinhood Chain (4663), cash token USDG" "d.network.chainId === $CHAIN && d.network.name === 'Robinhood Chain' && d.network.cashToken === 'USDG'"
check tools "GET /api/agent states the launch status and who may buy" 'typeof d.contractsDeployed === "boolean" && /^Status: /.test(d.status) && /US persons/.test(d.whoMayBuy.rule)'
DEPLOYED="$(node -e 'try { console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).contractsDeployed === true ? "true" : "false"); } catch { console.log("false"); }' < "$TMP/tools.body")"
show tools 'd.network.name + " chain " + d.network.chainId + ", contractsDeployed " + d.contractsDeployed + ", tools: " + d.tools.map(t => t.name).join(", ")'
echo "        (SaveEZ contracts deployed: $DEPLOYED; geo block expected: $GEO_BLOCK)"
get llms /llms.txt
status_is llms 200
for s in "/agents" "/mcp" "/api/agent" "/a2a" "claude mcp add --transport http saveez" "list_assets" "get_quote" "prepare_sip_plan" "wallet_sendCalls" "## Safety rules" "## Limits" "## Who may buy" "## XP and levels" "get_progress" "chain id 4663" "USDG" "I am not a US person"; do
  contains llms "llms.txt mentions: $s" "$s"
done
for s in "Base mainnet" "Base Sepolia" "chain id 8453" "chain id 84532" "AAPLc" "cbBTC" "MOCK"; do
  lacks llms "llms.txt never mentions: $s" "$s"
done
if [ "$DEPLOYED" = "true" ]; then contains llms "llms.txt says it is live" "Status: live"; else contains llms "llms.txt says market tools work now and transactions open at launch" "Read-only market tools work now"; fi
get llmsfull /llms-full.txt
contains llmsfull "llms-full.txt has input schemas" '"additionalProperties": false'
contains llmsfull "llms-full.txt documents usdg" '"usdg"'
get openapi /openapi.json
check openapi "OpenAPI 3.1 with every tool" 'd.openapi === "3.1.0" && ["list_assets","search_markets","get_quote","get_stock_aggregate","get_portfolio","get_progress","explain","prepare_buy","prepare_sip_plan","prepare_deposit","get_orders","prepare_sell","prepare_limit_sell","prepare_cancel_order"].every(t => d.paths["/api/agent/" + t])'
check openapi "OpenAPI: prepare tools are POST only" '!d.paths["/api/agent/prepare_buy"].get && !!d.paths["/api/agent/get_quote"].get'
check openapi "OpenAPI documents steps and walletSendCalls" '!!d.components.schemas.Step && !!d.components.schemas.WalletSendCalls'
check openapi "OpenAPI: chain id 4663, 451 and restricted_jurisdiction documented" "d.components.schemas.Network.properties.chainId.const === $CHAIN && !!d.paths['/api/agent/prepare_buy'].post.responses['451'] && d.components.schemas.Error.properties.code.enum.includes('restricted_jurisdiction')"
get catalog /.well-known/api-catalog
check catalog "API catalog linkset" 'Array.isArray(d.linkset) && d.linkset.length >= 3'
get card /.well-known/mcp/server-card.json
check card "MCP server card points at /mcp and lists 14 tools" 'd.url.endsWith("/mcp") && d.tools.length === 14'
check card "MCP server card: network, launch status and who may buy" "d.network.chainId === $CHAIN && typeof d.status.contractsDeployed === 'boolean' && d.whoMayBuy.attestation.startsWith('I am not a US person')"
get a2acard /.well-known/agent-card.json
check a2acard "A2A agent card points at /a2a" 'd.url.endsWith("/a2a") && d.skills.length >= 2'
get skills /.well-known/agent-skills/index.json
check skills "agent skills index" 'd.skills.length >= 2 && d.skills.every(s => s.digest.startsWith("sha256:"))'
get skill "/.well-known/agent-skills/saveez-invest/SKILL.md"
contains skill "invest skill mentions walletSendCalls" "walletSendCalls"
contains skill "invest skill names Robinhood Chain and USDG" "Robinhood Chain (chain id 4663). Cash token: USDG"
get aicat /.well-known/ai-catalog.json
check aicat "ai-catalog entries" 'd.entries.length >= 3'
get search "/.well-known/search?q=apple"
contains search "markdown search finds Apple" "AAPL"
get skillmd "/.well-known/agent-skills/saveez-market-data/SKILL.md"
contains skillmd "market-data skill explains XP and get_progress" "## XP and levels"
get xpmd /xp -H "Accept: text/markdown"
contains xpmd "/xp as markdown (content negotiation)" "# How XP works"
contains xpmd "/xp markdown has the level table" "| Level | Starts at (total XP) | Title |"
get xppage /xp
status_is xppage 200
contains xppage "/xp page shows the badges" "Badges"
get homemd / -H "Accept: text/markdown"
contains homemd "home page as markdown" "# SaveEZ"
contains homemd "home page markdown names Robinhood Chain" "Robinhood Chain"
get home /
if node -e 'process.exit(/^link:.*api-catalog/im.test(require("fs").readFileSync(0, "utf8")) ? 0 : 1)' < "$TMP/home.headers"; then ok "home page Link header names the API catalog"; else bad "home page Link header names the API catalog"; fi
get agentspage /agents
status_is agentspage 200
contains agentspage "/agents shows the Claude Code command" "claude mcp add --transport http saveez"
contains agentspage "/agents names Robinhood Chain" "Robinhood Chain"

echo
echo "b. Find Apple and the best price across venues (works before launch too)"
get list /api/agent/list_assets
check list "list_assets lists AAPL with its accepted spellings" 'd.ok && d.assets.some(a => a.ticker === "AAPL" && a.accepts.includes("$AAPL"))'
check list "list_assets: 22 Robinhood tokens, cash token USDG, launch status" "d.count === 22 && d.cashToken.symbol === 'USDG' && d.cashToken.decimals === 6 && d.contractsDeployed === ($DEPLOYED)"
get srch "/api/agent/search_markets?query=apple"
check srch "search_markets(apple) finds AAPL" 'd.ok && d.saveezAssets.length === 1 && d.saveezAssets[0].ticker === "AAPL"'
get quote "/api/agent/get_quote?ticker=apple&usdg=25"
check quote "get_quote(apple) answers in one sentence" 'd.ok && d.ticker === "AAPL" && typeof d.answer === "string" && d.answer.length > 20'
check quote "get_quote echoes the interpretation" 'Array.isArray(d.interpreted) && d.interpreted.some(x => x.startsWith("ticker: apple -> AAPL"))'
check quote "get_quote is for Robinhood Chain" "d.network.chainId === $CHAIN"
if [ "$DEPLOYED" != "true" ]; then check quote "get_quote before launch: the SaveEZ part says buys open at launch" 'd.saveez.available === false && /open at launch/.test(d.saveez.reason)'; fi
show quote 'd.answer'
get quoteold "/api/agent/get_quote?ticker=NVDA&usdc=10"
check quoteold "get_quote still accepts the old usdc field" 'd.ok && d.ticker === "NVDA" && d.interpreted.some(x => /^usdc: old field name -> usdg/.test(x))'
get quotedis "/api/agent/get_quote?ticker=dis"
check quotedis "get_quote(dis): a Robinhood token SaveEZ does not buy gets market data only" 'd.ok ? d.ticker === "DIS" && d.saveez.available === false : d.code === "unknown_ticker" || d.code === "market_unavailable"'
get quotebtc "/api/agent/get_quote?ticker=BTC"
status_is quotebtc 400
check quotebtc "get_quote(BTC): crypto is refused with the reason" 'd.ok === false && d.issues.some(i => /not crypto/.test(i))'
get agg "/api/agent/get_stock_aggregate?ticker=%24aapl"
check agg "get_stock_aggregate(\$aapl) maps to AAPL with a summary" 'd.ok && d.ticker === "AAPL" && d.summary && typeof d.summary.answer === "string"'
get explnet "/api/agent/explain?topic=network"
check explnet "explain(network): Robinhood Chain, USDG, launch status" 'd.ok && /Robinhood Chain \(chain id 4663\)/.test(d.text) && /USDG/.test(d.text) && /Status: /.test(d.text)'
get explxp "/api/agent/explain?topic=levels"
check explxp "explain(levels -> xp): XP rules as text and data (rules, level table, titles, streak, badges)" 'd.ok && d.topic === "xp" && d.xp.rules.length === 5 && d.xp.levels.table[1].startsAt === 100 && d.xp.titles[0].title === "Starter" && d.xp.streak.graceDays === 3 && d.xp.badges.length >= 9 && /XP/.test(d.text)'

echo
echo "c. \$25 weekly SIP into Apple for $WALLET"
post sipmiss /api/agent/prepare_sip_plan "{\"wallet\":\"$WALLET\",\"ticker\":\"AAPL\",\"usdg\":25,\"every\":\"weekly\"}"
if [ "$GEO_BLOCK" = "1" ]; then
  status_is sipmiss 451
else
  status_is sipmiss 400
  check sipmiss "missing buys: explained, never defaulted, corrected example has buys 12" 'd.code === "invalid_input" && d.issues.some(i => i.startsWith("buys:")) && d.example.arguments.buys === 12'
  if [ "$DEPLOYED" != "true" ]; then check sipmiss "before launch the input error also says a fixed call waits for launch" '/not_deployed until launch/.test(d.hint)'; fi
fi
post sip /api/agent/prepare_sip_plan "{\"wallet\":\"$WALLET\",\"ticker\":\"\$aapl\",\"usdg\":\"\$25\",\"every\":\"week\",\"buys\":\"12\"}"
prepared sip "SIP prepared from natural inputs" 'd.action === "recurring_buy" && d.interpreted.length >= 4'
if [ "$DEPLOYED" = "true" ] && [ "$GEO_BLOCK" != "1" ]; then
  check sip "steps are ordered, ETH value 0, named contracts" 'd.steps.every((s, i) => s.step === i + 1 && s.value === "0" && s.toName && !/Unknown/.test(s.toName) && s.description.length > 20)'
  check sip "the approval says who may take how much USDG, exactly" 'd.steps.some(s => s.approves && s.approves.exact === true && s.approves.amount === "300" && s.approves.token === "USDG")'
  check sip "walletSendCalls matches the steps (EIP-5792 2.0.0, hex chainId 0x1237)" 'const p = d.walletSendCalls.params[0]; return p.version === "2.0.0" && p.chainId === "0x1237" && p.calls.length === d.steps.length && p.calls.every((c, i) => c.to === d.steps[i].to && c.data === d.steps[i].data && c.value === "0x0")'
  check sip "summary, fees (with gas), risks, nextActions (attestation first), review link, follow-up" 'd.summary && d.fees.saveez && d.fees.gas && d.risks.length > 0 && /^Check who is buying first/.test(d.nextActions[0]) && d.jurisdiction.attestation && d.review.url.startsWith("http") && d.followUp && d.followUp.url.startsWith("http")'
  lacks sip "the prepared SIP never calls the cash token USDC" "USDC token"
  show sip 'd.summary'
  show sip 'd.steps.map(s => s.step + ". " + s.description).join(" | ")'
fi
show sip 'd.ok ? d.summary : d.error'

echo
echo "d. Buy \$10 of Nvidia once"
post buy /api/agent/prepare_buy "{\"wallet\":\"$WALLET\",\"ticker\":\"Nvidia\",\"usdg\":\"\$10\"}"
prepared buy "one-time buy prepared, no SaveEZ fee" 'd.action === "buy" && d.steps.some(s => s.method === "invest") && d.fees.saveezUsdg === "0"'

echo
echo "e. Put 50 USDG to work earning interest"
post dep /api/agent/prepare_deposit "{\"wallet\":\"$WALLET\",\"usdg\":50}"
prepared dep "deposit prepared, ends with earn" 'd.steps[d.steps.length - 1].method === "earn"'

echo
echo "e2. Selling: open orders; selling and cancelling are exits (never 451)"
get ords "/api/agent/get_orders?wallet=$SAMPLE"
check ords "get_orders: a list of open orders, or not_deployed before selling launches" 'd.ok ? Array.isArray(d.orders) && typeof d.keeperAllowed === "boolean" : d.code === "not_deployed"'
post cancel /api/agent/prepare_cancel_order "{\"wallet\":\"$WALLET\",\"all\":true}"
check cancel "prepare_cancel_order is never refused for the country (exit)" 'd.code !== "restricted_jurisdiction" && d.code !== "geo_not_configured"'
show cancel 'd.ok ? d.summary : d.error'
post sale /api/agent/prepare_sell "{\"wallet\":\"$WALLET\",\"ticker\":\"NVDA\",\"amount\":\"1\",\"attested\":false}"
check sale "prepare_sell is never refused for the country or attested:false (selling is an exit)" 'd.code !== "restricted_jurisdiction" && d.code !== "geo_not_configured" && !(d.code === "refused" && /not confirmed/i.test(d.error || ""))'
show sale 'd.ok ? d.summary : d.error'

echo
echo "f. Portfolio of $SAMPLE"
get port "/api/agent/get_portfolio?wallet=$SAMPLE"
if [ "$DEPLOYED" = "true" ]; then
  check port "portfolio has a summary, totals and holdings" 'd.ok && d.summary && d.totals && Array.isArray(d.holdings) && d.viewUrl.includes("view=")'
else
  status_is port 422
  check port "portfolio before launch: not_deployed with the clear message" "d.ok === false && d.code === 'not_deployed' && d.error.startsWith('$NOT_DEPLOYED_MSG')"
fi
show port 'd.ok ? d.summary : d.error'
get prog "/api/agent/get_progress?wallet=$SAMPLE"
if [ "$DEPLOYED" = "true" ]; then
  check prog "get_progress: level, XP, next level, streak and badges" 'd.ok && d.level >= 1 && typeof d.xp === "number" && d.nextLevel.startsAt > d.xp - 1 && typeof d.streak.buysInARow === "number" && Array.isArray(d.badges.earned) && Array.isArray(d.badges.locked) && Array.isArray(d.notRead)'
else
  status_is prog 422
  check prog "get_progress before launch: not_deployed with the clear message" "d.ok === false && d.code === 'not_deployed' && d.error.startsWith('$NOT_DEPLOYED_MSG')"
fi
show prog 'd.ok ? d.summary : d.error'
get portbad "/api/agent/get_portfolio?wallet=0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD"
check portbad "bad checksum is refused and explained" 'd.ok === false && d.issues.some(i => /checksum/.test(i))'

echo
echo "g. Malformed inputs: every error must say how to fix the call"
if [ "$GEO_BLOCK" = "1" ]; then
  echo "        (skipped: prepare_* answers 451 before validation from a blocked country)"
else
  bad_call() { # NAME BODY EXPECTED-REGEX
    post "$1" /api/agent/prepare_buy "$2"
    check "$1" "$1: refused with issues, accepted values and an example" "d.ok === false && Array.isArray(d.issues) && d.issues.some(i => new RegExp(String.raw\`$3\`, \"i\").test(i)) && d.example && d.example.tool === \"prepare_buy\" && d.accepted"
  }
  bad_call g_unknown "{\"wallet\":\"$WALLET\",\"ticker\":\"XYZQ\",\"usdg\":\"10\"}" 'Accepted tickers: .*AAPL'
  bad_call g_typo "{\"wallet\":\"$WALLET\",\"ticker\":\"APPL\",\"usdg\":\"10\"}" 'Did you mean AAPL'
  bad_call g_crypto "{\"wallet\":\"$WALLET\",\"ticker\":\"ETH\",\"usdg\":\"10\"}" 'not crypto'
  bad_call g_zero "{\"wallet\":\"$WALLET\",\"ticker\":\"AAPL\",\"usdg\":0}" 'above 0'
  bad_call g_huge "{\"wallet\":\"$WALLET\",\"ticker\":\"AAPL\",\"usdg\":\"1000000\"}" 'at most 500 USDG'
  bad_call g_comma "{\"wallet\":\"$WALLET\",\"ticker\":\"AAPL\",\"usdg\":\"1,000\"}" 'commas'
  bad_call g_nowallet "{\"ticker\":\"AAPL\",\"usdg\":\"25\"}" 'wallet: required'
  bad_call g_to "{\"wallet\":\"$WALLET\",\"ticker\":\"AAPL\",\"usdg\":\"25\",\"to\":\"0x1111111111111111111111111111111111111111\"}" '^to: not accepted'
  bad_call g_alias "{\"wallet\":\"$WALLET\",\"asset\":\"AAPL\",\"amount\":\"25\"}" 'Did you mean "ticker"'
  check g_alias "near-miss field values move into the corrected example" 'd.example.arguments.ticker === "AAPL" && d.example.arguments.usdg === "25"'
  post g_cap /api/agent/prepare_sip_plan "{\"wallet\":\"$WALLET\",\"ticker\":\"AAPL\",\"usdg\":25,\"every\":\"weekly\",\"buys\":52}"
  check g_cap "SIP over the cap: says the total and the buys that fit" 'd.ok === false && d.issues.some(i => /1300.*USDG.*buys: 20/.test(i)) && d.example.arguments.buys === 20'
  post g_monthly /api/agent/prepare_sip_plan "{\"wallet\":\"$WALLET\",\"ticker\":\"AAPL\",\"usdg\":25,\"every\":\"monthly\",\"buys\":12}"
  check g_monthly "monthly: explains the closest option" 'd.ok === false && d.issues.some(i => /every_4_weeks/.test(i))'
  post g_json /api/agent/prepare_buy "not json"
  check g_json "invalid JSON body: says so, with an example" 'd.ok === false && d.example'
fi
get g_getprep /api/agent/prepare_buy
check g_getprep "GET on a prepare tool: says use POST, with an example body" 'd.ok === false && d.example && d.example.method === "POST" && d.example.body.usdg'
get g_tool /api/agent/get_price
status_is g_tool 404
check g_tool "unknown tool: suggests the right one" '/get_quote/.test(d.error)'
for v in "aapl" "%24AAPL" "Apple"; do
  get "g_case_$v" "/api/agent/get_quote?ticker=$v"
  check "g_case_$v" "get_quote accepts \"$v\"" 'd.ok && d.ticker === "AAPL"'
done

echo
echo "h. MCP and A2A"
mcp m_init '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}'
check m_init "initialize: server info and instructions (network, status, who may buy)" "d.result.serverInfo.name === 'SaveEZ' && /list_assets/.test(d.result.instructions) && /Robinhood Chain \\(chain id 4663\\)/.test(d.result.instructions) && /Status: /.test(d.result.instructions) && /US persons/.test(d.result.instructions)"
mcp m_note '{"jsonrpc":"2.0","method":"notifications/initialized"}'
status_is m_note 202
mcp m_list '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
check m_list "tools/list: 14 tools, strict schemas, descriptions say when to use them" 'd.result.tools.length === 14 && d.result.tools.every(t => t.inputSchema.additionalProperties === false && /^Use /.test(t.description))'
check m_list "MCP and REST tool names match" 'JSON.stringify(d.result.tools.map(t => t.name)) === JSON.stringify(["list_assets","search_markets","get_quote","get_stock_aggregate","get_portfolio","get_progress","explain","prepare_buy","prepare_sip_plan","prepare_deposit","get_orders","prepare_sell","prepare_limit_sell","prepare_cancel_order"])'
check m_list "buy, plan and deposit tools take usdg (usdc only as a deprecated alias)" 'd.result.tools.filter(t => ["prepare_buy","prepare_sip_plan","prepare_deposit"].includes(t.name)).every(t => t.inputSchema.properties.usdg && t.inputSchema.properties.usdc.deprecated === true)'
mcp m_quote '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_quote","arguments":{"ticker":"NVDA","usdg":10}}}'
check m_quote "tools/call get_quote: structured result" 'd.result.isError === false && d.result.structuredContent.ticker === "NVDA" && d.result.structuredContent.network.chainId === 4663'
mcp m_xp '{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"explain","arguments":{"topic":"xp"}}}'
check m_xp "tools/call explain(xp): structured XP rules" 'd.result.isError === false && d.result.structuredContent.topic === "xp" && d.result.structuredContent.xp.rules.length === 5'
mcp m_bad '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"prepare_buy","arguments":{"wallet":"vitalik.eth","ticker":"NVDA","usdg":"10"}}}'
if [ "$GEO_BLOCK" = "1" ]; then
  check m_bad "tools/call prepare_buy from a blocked country: isError restricted_jurisdiction" 'd.result.isError === true && d.result.structuredContent.code === "restricted_jurisdiction"'
else
  check m_bad "tools/call with an ENS name: isError with the fix" 'd.result.isError === true && d.result.structuredContent.issues.some(i => /ENS/.test(i))'
fi
mcp m_unknown '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"buy","arguments":{}}}'
check m_unknown "unknown tool over MCP suggests prepare_buy" 'd.error && /prepare_buy/.test(d.error.message)'
get m_get /mcp
status_is m_get 405
post a_text /a2a '{"jsonrpc":"2.0","id":1,"method":"message/send","params":{"message":{"role":"user","messageId":"1","parts":[{"kind":"text","text":"What is the best price for Apple stock?"}]}}}'
check a_text "A2A text about Apple gets a quote" 'd.result.parts[1].data.tool === "get_quote" && d.result.parts[1].data.ticker === "AAPL"'
post a_xp /a2a '{"jsonrpc":"2.0","id":4,"method":"message/send","params":{"message":{"role":"user","messageId":"4","parts":[{"kind":"text","text":"How does XP work?"}]}}}'
check a_xp "A2A text about XP gets the xp topic" 'd.result.parts[1].data.tool === "explain" && d.result.parts[1].data.topic === "xp"'
post a_sip /a2a "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"message/send\",\"params\":{\"message\":{\"role\":\"user\",\"messageId\":\"2\",\"parts\":[{\"kind\":\"text\",\"text\":\"Set up a \$25 weekly SIP into Apple for $WALLET\"}]}}}"
if [ "$GEO_BLOCK" = "1" ]; then
  check a_sip "A2A SIP request from a blocked country: no pre-filled call, the reason instead" 'const x = d.result.parts[1].data; return !x.suggestedCall && x.restricted && x.restricted.code === "restricted_jurisdiction"'
else
  check a_sip "A2A SIP request returns a pre-filled call (usdg), not transactions" 'const x = d.result.parts[1].data; return x.suggestedCall && x.suggestedCall.tool === "prepare_sip_plan" && x.suggestedCall.arguments.usdg === "25" && !x.steps'
fi
post a_data /a2a "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"message/send\",\"params\":{\"message\":{\"role\":\"user\",\"messageId\":\"3\",\"parts\":[{\"kind\":\"data\",\"data\":{\"tool\":\"prepare_deposit\",\"arguments\":{\"wallet\":\"$WALLET\",\"usdg\":\"10\"}}}]}}}"
if [ "$GEO_BLOCK" = "1" ]; then
  check a_data "A2A prepare data part from a blocked country: restricted_jurisdiction" 'd.result.parts[1].data.code === "restricted_jurisdiction"'
elif [ "$DEPLOYED" = "true" ]; then
  check a_data "A2A data part prepares the same steps as REST" 'const x = d.result.parts[1].data; return x.ok === true && Array.isArray(x.steps) && !!x.walletSendCalls'
else
  check a_data "A2A data part before launch: not_deployed with the clear message" "const x = d.result.parts[1].data; return x.ok === false && x.code === 'not_deployed' && x.error.startsWith('$NOT_DEPLOYED_MSG')"
fi

echo
echo "Passed: $PASS  Failed: $FAIL"
if [ "$FAIL" -gt 0 ]; then
  printf '  - %s\n' "${FAILED[@]}"
  exit 1
fi
