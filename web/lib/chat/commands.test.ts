import { test } from "node:test";
import assert from "node:assert/strict";
import { CASH, NETWORK_NAME } from "../network.ts";
import { completeDraft, COMMANDS, notVaultAsset, parseCommand, suggestAssets, symbolOfTicker, tickerOf, type CommandContext, type CommandResult } from "./commands.ts";
import { recipientProblem } from "./recipient.ts";
import { parseIntent, type Intent } from "./intent.ts";
import type { InfoContext } from "./info.ts";
import { ME, positions, shares, usd, VAULT } from "./test-fixtures.ts";

const C = CASH.symbol;
const ADDR_A = "0x582fcE4Eb22Eb3DFA908cA397d16A4C6f511D34C";
const ADDR_B = "0x1234567890abcdef1234567890abcdef12345678";

const info = (over: Partial<InfoContext> = {}): InfoContext => ({
  me: ME,
  vault: VAULT,
  predictedVault: VAULT,
  positions: positions({ NVDA: { idle: shares(1) }, AAPL: { idle: shares(0.1) }, TSLA: { idle: shares(2) } }),
  borrowCapBps: 5000n,
  walletUsdc: usd(100),
  vaultUsdc: usd(5),
  earning: usd(20),
  nowSec: 1_800_000_000,
  ...over,
});
const CTX: CommandContext = { held: ["NVDA", "AAPL"] };
const parse = (t: string, ctx = CTX) => parseCommand(t, ctx);

/** The result is an intent that also passes the network-side check, and matches. */
function intentOf(r: CommandResult): Intent {
  assert.ok(r, "expected a result");
  assert.equal(r.kind, "intent", r.kind === "error" ? r.message : r.kind === "ask" ? r.question : JSON.stringify(r));
  const i = (r as { intent: Intent }).intent;
  const again = parseIntent(JSON.parse(JSON.stringify(i)));
  assert.ok(again.ok, again.ok ? "" : again.error);
  assert.deepEqual(again.intent, i);
  return i;
}
const errorOf = (r: CommandResult, match?: RegExp) => {
  assert.ok(r && r.kind === "error", `expected an error, got ${JSON.stringify(r)}`);
  if (match) assert.match(r.message, match);
  return r.message;
};

test("amounts: 1$, $1, 1, 1.5$ and 1,000$ are USDG; 0, -1 and 7 decimals are refused", () => {
  for (const [t, want] of [["1$", "1"], ["$1", "1"], ["1", "1"], ["1.5$", "1.5"], ["5.50", "5.50"], ["1,000$", "1000"], ["$1,000", "1000"], ["0.000001", "0.000001"]] as const)
    assert.deepEqual(intentOf(parse(`/stop-earning ${t}`)).params, { usdc: want }, t);
  errorOf(parse("/earn 0"), /above zero/);
  errorOf(parse("/earn 0.00"), /above zero/);
  errorOf(parse("/earn -1"), /above zero/);
  errorOf(parse("/earn 1.1234567"), new RegExp(`${C} has at most 6 decimals`));
  errorOf(parse("/earn $1$"), /positive/);
  // Red audit R2-A03: a comma that is not a thousands group says why.
  errorOf(parse("/earn 1,00$"), /Use a dot for decimals/);
  errorOf(parse("/earn 0,5"), /Use a dot for decimals/);
});

test("amounts: percents 1 to 100 and all only where the command takes them", () => {
  assert.deepEqual(intentOf(parse("/withdraw $NVDA 10%")).params, { asset: "NVDA", amount: "10", unit: "percent" });
  assert.deepEqual(intentOf(parse("/withdraw $NVDA 12.5%")).params, { asset: "NVDA", amount: "12.5", unit: "percent" });
  assert.deepEqual(intentOf(parse("/withdraw $NVDA all")).params, { asset: "NVDA", amount: "100", unit: "percent" });
  assert.deepEqual(intentOf(parse("/withdraw $NVDA ALL")).params, { asset: "NVDA", amount: "100", unit: "percent" });
  errorOf(parse("/withdraw $NVDA 150%"), /between 1% and 100%/);
  errorOf(parse("/withdraw $NVDA 0%"), /between 1% and 100%/);
  errorOf(parse("/buy $NVDA 10%"), new RegExp(`${C} amount`));
  errorOf(parse("/buy $NVDA all"), /"all" does not work/);
  errorOf(parse("/lock $NVDA all"), /"all" does not work/);
});

test("caps go through parseAction: buy 501 and send 101 refused, repay 10000 accepted", () => {
  assert.equal(intentOf(parse("/buy $NVDA 500")).action, "buy");
  errorOf(parse("/buy $NVDA 501"), new RegExp(`at most 500 ${C}`));
  errorOf(parse("/borrow $NVDA 501"), /at most 500/);
  errorOf(parse("/gift @maria 501"), /at most 500/);
  errorOf(parse("/earn 500.01"), /at most 500/);
  assert.equal(intentOf(parse(`/send ${C} 100 to @maria`)).action, "send");
  errorOf(parse(`/send ${C} 101 to @maria`), new RegExp(`at most 100 ${C}`));
  errorOf(parse("/send $NVDA 100.5 to @maria"), /at most 100/);
  assert.deepEqual(intentOf(parse("/repay 10000")).params, { asset: "every_loan", usdc: "10000", all: false });
  assert.deepEqual(intentOf(parse("/stop-earning 10000")).params, { usdc: "10000" });
  errorOf(parse("/earn 1234567890"), /too large/);
});

test("tickers: $nvda, NVDA and GOOG resolve to vault assets; other tickers, old app symbols and look-alikes are refused", () => {
  for (const t of ["$nvda", "NVDA", "$NVDA", "nvda"]) assert.equal((intentOf(parse(`/buy ${t} 5`)).params as { asset: string }).asset, "NVDA", t);
  assert.equal((intentOf(parse("/buy $GOOG 5")).params as { asset: string }).asset, "GOOGL");
  assert.equal((intentOf(parse("/buy spy 5")).params as { asset: string }).asset, "SPY");
  // Not a vault asset (another Robinhood token, or nothing at all): say so and point to Markets.
  errorOf(parse("/buy $XYZ 5"), /^\$XYZ is not one of SaveEZ's 21 vault assets\. Type \$ to see them\. Other Robinhood tokens are on the Markets page\.$/);
  errorOf(parse("/buy $NFLX 5"), /NFLX is not one of SaveEZ's 21 vault assets.*Markets page/);
  // The old app symbols (mNVDA, mcbBTC) are gone.
  for (const t of ["mNVDA", "$mnvda", "$cbBTC", "$WETH", "GOLD"]) errorOf(parse(`/buy ${t} 5`), /not one of SaveEZ's 21 vault assets/);
  // Cyrillic A at the end of NVDA.
  errorOf(parse("/buy $NVDА 5"), /plain letters/);
  errorOf(parse("$NVDА", { held: [], info: info() }), /plain letters/);
  errorOf(parse(`/buy ${C} 5`), new RegExp(`${C} is cash, not an asset`));
  errorOf(parse("/buy USDC 5"), new RegExp(`There is no USDC on SaveEZ: the cash on ${NETWORK_NAME} is ${C}`));
  assert.equal(tickerOf("AAPL"), "AAPL");
  assert.equal(tickerOf(C), C);
  assert.equal(symbolOfTicker("$aapl"), "AAPL");
  assert.equal(symbolOfTicker("goog"), "GOOGL");
  assert.equal(symbolOfTicker(C), null);
  assert.equal(symbolOfTicker("USDC"), null);
  assert.equal(symbolOfTicker("NFLX"), null);
  assert.equal(symbolOfTicker("NВDA"), null);
  assert.equal(notVaultAsset("amzn x"), "That is not one of SaveEZ's 21 vault assets. Type $ to see them. Other Robinhood tokens are on the Markets page.");
});

test("every command's happy path is an intent that passes parseAction", () => {
  const cases: [string, Intent][] = [
    ["/buy $NVDA 20$", { action: "buy", params: { asset: "NVDA", usdc: "20" } }],
    ["/send $NVDA 5 to @Maria", { action: "send", params: { to: { kind: "id", id: "maria" }, asset: "NVDA", amount: "5", unit: "usdc", from: "vault" } }],
    [`/send ${C} 5 to ez-7kq2m9xa`, { action: "send", params: { to: { kind: "id", id: "EZ-7KQ2M9XA" }, asset: C, amount: "5", unit: "usdc", from: "wallet" } }],
    [`/send ${C.toLowerCase()} 5 to maria from vault`, { action: "send", params: { to: { kind: "id", id: "maria" }, asset: C, amount: "5", unit: "usdc", from: "vault" } }],
    ["/earn 50", { action: "earn", params: { usdc: "50" } }],
    ["/lend 50", { action: "earn", params: { usdc: "50" } }],
    ["/stop-earning all", { action: "stop_earning", params: { usdc: "all" } }],
    ["/unlend 2.5", { action: "stop_earning", params: { usdc: "2.5" } }],
    ["/borrow $NVDA 20", { action: "borrow", params: { asset: "NVDA", usdc: "20", risk: "mid" } }],
    ["/borrow $NVDA 20$ HIGH", { action: "borrow", params: { asset: "NVDA", usdc: "20", risk: "high" } }],
    ["/repay all", { action: "repay", params: { asset: "every_loan", usdc: "0", all: true } }],
    ["/repay $NVDA 3", { action: "repay", params: { asset: "NVDA", usdc: "3", all: false } }],
    ["/lock $NVDA 50%", { action: "lock", params: { asset: "NVDA", amount: "50", unit: "percent" } }],
    ["/unlock $NVDA 10$", { action: "unlock", params: { asset: "NVDA", amount: "10", unit: "usdc" } }],
    [`/withdraw ${C} all`, { action: "withdraw", params: { asset: C, amount: "100", unit: "percent" } }],
    ["/withdraw $NVDA 25%", { action: "withdraw", params: { asset: "NVDA", amount: "25", unit: "percent" } }],
    ["/withdraw $AAPL 5$", { action: "withdraw", params: { asset: "AAPL", amount: "5", unit: "usdc" } }],
    ["/gift @maria 10$ $AAPL", { action: "gift", params: { recipient_id: "maria", usdc: "10", box: "one_stock", asset: "AAPL" } }],
    ["/gift EZ-7KQ2M9XA 10", { action: "gift", params: { recipient_id: "EZ-7KQ2M9XA", usdc: "10", box: "my_mix" } }],
  ];
  for (const [t, want] of cases) {
    const r = parse(t);
    assert.deepEqual(intentOf(r), want, t);
    // The completed text names the recipient, so the agent's own recipient check passes too.
    assert.equal(recipientProblem(want, (r as { text: string }).text), null, t);
  }
  // Command names are case-insensitive.
  assert.equal(intentOf(parse("/BUY $NVDA 1")).action, "buy");
});

test("/sell, /limit-sell and /cancel-orders become sell intents (vault by default, from wallet when said)", () => {
  assert.deepEqual(intentOf(parse("/sell $NVDA 25%")), { action: "sell", params: { asset: "NVDA", amount: "25", unit: "percent" } });
  assert.deepEqual(intentOf(parse("/sell $AAPL all from wallet")), { action: "sell", params: { asset: "AAPL", amount: "100", unit: "percent", from: "wallet" } });
  assert.deepEqual(intentOf(parse("/sell $NVDA 20$")), { action: "sell", params: { asset: "NVDA", amount: "20", unit: "usdc" } });
  // The card cap applies to a USDG amount, and a sell never takes an address or a recipient.
  errorOf(parse("/sell $NVDA 501$"), /at most 500/);
  errorOf(parse(`/sell $NVDA 5 to ${ADDR_A}`));
  errorOf(parse("/sell $NVDA 5 to @maria"));
  assert.ok(COMMANDS.some((c) => c.name === "/sell"));
  // Limit sell: a percent or all, "at" a USDG price per share.
  assert.deepEqual(intentOf(parse("/limit-sell $AAPL 50% at 400")), { action: "limit_sell", params: { asset: "AAPL", amount: "50", unit: "percent", price: "400" } });
  assert.deepEqual(intentOf(parse("/limit $AAPL all at 412.50 from wallet")), { action: "limit_sell", params: { asset: "AAPL", amount: "100", unit: "percent", price: "412.50", from: "wallet" } });
  errorOf(parse("/limit-sell $AAPL 50%"), /price per share/);
  errorOf(parse("/limit-sell $AAPL 5 at 400"), /percent/);
  errorOf(parse("/limit-sell $AAPL 50% at all"), /price per share/);
  const ask = parse("/limit-sell $AAPL at 400");
  assert.equal(ask?.kind, "ask");
  if (ask?.kind === "ask") {
    assert.equal(ask.need, "amount");
    assert.deepEqual(ask.chips.map((c) => c.text), ["/limit-sell $AAPL 25% at 400", "/limit-sell $AAPL 50% at 400", "/limit-sell $AAPL all at 400"]);
    assert.doesNotMatch(ask.question, new RegExp(C));
    assert.deepEqual(intentOf(completeDraft(ask.draft, "30%", CTX)), { action: "limit_sell", params: { asset: "AAPL", amount: "30", unit: "percent", price: "400" } });
  }
  // Cancel: one asset, or all open orders.
  assert.deepEqual(intentOf(parse("/cancel-orders $AAPL")), { action: "cancel_order", params: { asset: "AAPL" } });
  assert.deepEqual(intentOf(parse("/cancel-orders")), { action: "cancel_order", params: { asset: "all" } });
  errorOf(parse("/cancel-orders $AAPL now"), /extra words/);
});

test("info commands: /balance, /positions, /portfolio, /help, $NVDA and /borrow $NVDA", () => {
  const c = { held: [], info: info() };
  assert.equal((parse("/balance", c) as { view: { kind: string } }).view.kind, "balance");
  assert.equal((parse("/positions", c) as { view: { kind: string } }).view.kind, "positions");
  assert.equal((parse("/portfolio", c) as { view: { kind: string } }).view.kind, "positions");
  const help = parse("/help") as { kind: string; view: { kind: string; commands: unknown[] } };
  assert.equal(help.view.kind, "help");
  assert.equal(help.view.commands, COMMANDS);
  for (const m of COMMANDS) {
    assert.ok(m.name.startsWith("/"));
    assert.doesNotMatch(`${m.usage} ${m.description} ${m.example}`, /—|USDC|test|mock/);
  }
  const t = parse("$nvda", c) as { kind: string; view: { kind: string; symbol: string } };
  assert.equal(t.kind, "info");
  assert.equal(t.view.kind, "ticker");
  assert.equal(t.view.symbol, "NVDA");
  const b = parse("/borrow $NVDA", c) as { view: { kind: string } };
  assert.equal(b.view.kind, "borrow_max");
  // Without balances loaded, info views say so instead of showing zeros.
  errorOf(parse("/balance"), /loading/);
  errorOf(parse("$NVDA"), /loading/);
  errorOf(parse("$XYZ", c), /\$XYZ is not one of SaveEZ's 21 vault assets.*Markets page/);
  errorOf(parse("$NFLX", c), /Markets page/);
  errorOf(parse(`$${C}`, c), /cash/);
  errorOf(parse("$USDC", c), new RegExp(`no USDC on SaveEZ.*${C}`));
  // Not a ticker: goes to the model.
  assert.equal(parse("$5", c), null);
  assert.equal(parse("$NVDA?", c), null);
  assert.equal(parse("$NVDA is up today", c), null);
});

test("invest-only assets: /borrow $TSLA and /lock $TSLA are refused", () => {
  const c = { held: [], info: info() };
  errorOf(parse("/borrow $TSLA", c), /invest only/);
  errorOf(parse("/borrow $TSLA 5", c), /invest only/);
  errorOf(parse("/lock $TSLA 5"), /invest only/);
  errorOf(parse("/unlock $TSLA 5"), /invest only/);
  errorOf(parse("/repay $TSLA 5"), /invest only/);
  // Buying and withdrawing an invest-only asset is fine.
  assert.equal(intentOf(parse("/buy $TSLA 5")).action, "buy");
  assert.equal(intentOf(parse("/withdraw $TSLA all")).action, "withdraw");
});

test("missing pieces are asked for, with chips that are the full command", () => {
  const amount = parse("/buy $NVDA");
  assert.ok(amount && amount.kind === "ask");
  assert.equal(amount.need, "amount");
  assert.equal(amount.question, `How much NVIDIA, in ${C}?`);
  assert.deepEqual(amount.draft, { command: "buy", asset: "NVDA", partial: "/buy $NVDA" });
  assert.deepEqual(amount.chips.map((c) => [c.label, c.text]), [["$5", "/buy $NVDA 5$"], ["$10", "/buy $NVDA 10$"], ["$20", "/buy $NVDA 20$"], ["$50", "/buy $NVDA 50$"]]);
  for (const c of amount.chips) assert.equal(intentOf(parse(c.text)).action, "buy");

  const asset = parse("/buy 20");
  assert.ok(asset && asset.kind === "ask");
  assert.equal(asset.need, "asset");
  assert.equal(asset.question, "Which asset?");
  assert.ok(asset.chips.length <= 4);
  // Held assets first.
  assert.deepEqual(asset.chips.slice(0, 2).map((c) => c.text), ["/buy $NVDA 20$", "/buy $AAPL 20$"]);

  const both = parse("/buy");
  assert.ok(both && both.kind === "ask" && both.need === "asset");

  const who = parse("/send $NVDA 5");
  assert.ok(who && who.kind === "ask");
  assert.equal(who.need, "recipient");
  assert.equal(who.question, "Who is it for? Type a SaveEZ ID, @username or an address.");
  assert.deepEqual(who.chips, []);

  const borrow = parse("/borrow");
  assert.ok(borrow && borrow.kind === "ask" && borrow.need === "asset");
  for (const c of borrow.chips) {
    assert.match(c.text, /^\/borrow \$\w+$/);
    assert.equal(c.kind, "question");
  }
  // Withdraw asks with the cash token first, then what is held.
  const withdrawAsk = parse("/withdraw");
  assert.ok(withdrawAsk && withdrawAsk.kind === "ask");
  assert.deepEqual(withdrawAsk.chips.map((c) => c.text), [`/withdraw ${C}`, "/withdraw $NVDA", "/withdraw $AAPL"]);
  const cashAmount = parse(`/withdraw ${C}`);
  assert.ok(cashAmount && cashAmount.kind === "ask" && cashAmount.need === "amount");
  assert.match(cashAmount.question, new RegExp(`^How much ${C}\\? Type a ${C} amount like 20\\$`));
  const repay = parse("/repay");
  assert.ok(repay && repay.kind === "ask" && repay.need === "amount");
  assert.ok(repay.chips.some((c) => c.text === "/repay all"));
  const gift = parse("/gift");
  assert.ok(gift && gift.kind === "ask" && gift.need === "recipient");
});

test("drafts: the next message completes the missing piece, anything else drops it", () => {
  const a = parse("/buy $NVDA");
  assert.ok(a && a.kind === "ask");
  for (const t of ["30", "30$", "$30", " 30 "]) assert.deepEqual(intentOf(completeDraft(a.draft, t, CTX)).params, { asset: "NVDA", usdc: "30" }, t);
  assert.equal(completeDraft(a.draft, "what is NVIDIA?", CTX), null);
  assert.equal(completeDraft(a.draft, "/help", CTX), null);
  assert.equal(completeDraft(a.draft, "$NVDA", CTX), null);
  errorOf(completeDraft(a.draft, "0", CTX), /above zero/);

  const b = parse("/buy 20");
  assert.ok(b && b.kind === "ask");
  assert.deepEqual(intentOf(completeDraft(b.draft, "$NVDA", CTX)).params, { asset: "NVDA", usdc: "20" });
  assert.deepEqual(intentOf(completeDraft(b.draft, "aapl", CTX)).params, { asset: "AAPL", usdc: "20" });
  assert.equal(completeDraft(b.draft, "$XYZ", CTX), null);
  assert.equal(completeDraft(b.draft, "$NFLX", CTX), null);
  assert.equal(completeDraft(b.draft, C, CTX), null);
  assert.equal(completeDraft(b.draft, "30", CTX), null);

  // Asset then amount: two questions in a row.
  const c = parse("/buy");
  assert.ok(c && c.kind === "ask");
  const c2 = completeDraft(c.draft, "$NVDA", CTX);
  assert.ok(c2 && c2.kind === "ask" && c2.need === "amount");
  assert.equal(intentOf(completeDraft(c2.draft, "5", CTX)).action, "buy");

  // Withdraw takes the cash token as the missing asset.
  const w = parse("/withdraw");
  assert.ok(w && w.kind === "ask");
  const w2 = completeDraft(w.draft, C.toLowerCase(), CTX);
  assert.ok(w2 && w2.kind === "ask" && w2.need === "amount");

  const d = parse("/send $NVDA 5");
  assert.ok(d && d.kind === "ask");
  assert.deepEqual((intentOf(completeDraft(d.draft, "@maria", CTX)).params as { to: unknown }).to, { kind: "id", id: "maria" });
  assert.deepEqual((intentOf(completeDraft(d.draft, "to EZ-7KQ2M9XA", CTX)).params as { to: unknown }).to, { kind: "id", id: "EZ-7KQ2M9XA" });
  const viaAddress = completeDraft(d.draft, ADDR_A, CTX);
  assert.deepEqual((intentOf(viaAddress).params as { to: unknown }).to, { kind: "typed_address" });
  assert.ok((viaAddress as { text: string }).text.includes(ADDR_A));
  assert.equal(completeDraft(d.draft, "cancel", CTX), null);
  assert.equal(completeDraft(d.draft, "who should I send it to?", CTX), null);
  assert.equal(completeDraft(d.draft, "30", CTX), null);

  const g = parse("/gift @maria");
  assert.ok(g && g.kind === "ask" && g.need === "amount");
  assert.deepEqual(intentOf(completeDraft(g.draft, "$10", CTX)).params, { recipient_id: "maria", usdc: "10", box: "my_mix" });
  // A gift never goes to an address.
  const g2 = parse("/gift");
  assert.ok(g2 && g2.kind === "ask");
  errorOf(completeDraft(g2.draft, ADDR_A, CTX), /not an address/);
  // A broken draft is dropped.
  assert.equal(completeDraft({ command: "nope", partial: "/nope" }, "5", CTX), null);
});

test("unknown commands, mid-sentence slashes and extra words", () => {
  errorOf(parse("/foo"), /^Unknown command\. Type \/help to see the commands\.$/);
  errorOf(parse("/buyy $NVDA 5"), /Unknown command/);
  assert.equal(parse("what does 50/50 mean?"), null);
  assert.equal(parse("can I /buy $NVDA 5"), null);
  assert.equal(parse("Buy $20 of Apple"), null);
  errorOf(parse("/buy $NVDA 5 please"), /extra words.*\/buy \$TICKER amount/);
  errorOf(parse("/balance now"), /extra words/);
  errorOf(parse("/buy $NVDA $AAPL 5"), /extra words/);
  errorOf(parse(`/send ${C} 5 to @maria from bank`), /from wallet/);
  errorOf(parse("/borrow $NVDA mid"), /amount/);
  assert.equal((parse("/") as { view: { kind: string } }).view.kind, "help");
});

test("sends to a typed 0x address: typed_address, and no address anywhere in the intent", () => {
  const r = parse(`/send ${C} 5 to ${ADDR_A}`);
  const i = intentOf(r);
  assert.deepEqual(i.params, { to: { kind: "typed_address" }, asset: C, amount: "5", unit: "usdc", from: "wallet" });
  assert.doesNotMatch(JSON.stringify(i), /0x/i);
  assert.equal(recipientProblem(i, (r as { text: string }).text), null);
  errorOf(parse(`/send ${C} 5 to ${ADDR_A} ${ADDR_B}`), /more than one address/);
  errorOf(parse(`/send ${C} 5 to ${ADDR_A} from ${ADDR_B}`), /more than one address/);
  errorOf(parse(`/send ${C} 5 to ${ADDR_A} @maria`), /not both/);
  errorOf(parse(`/send ${C} 5 to EZ-7KQ2M9XA ${ADDR_A}`), /not both/);
  errorOf(parse(`/send ${C} 5 to 0x1234`), /not complete/);
  errorOf(parse(`/gift ${ADDR_A} 5`), /not an address/);
  errorOf(parse(`/send ${C} 5 to EZ-0000IIII`), /not a SaveEZ ID/);
  errorOf(parse(`/send ${C} 5 to @a`), /not a username/);
  // USDC is not the cash token here: refused with the right name, never silently swapped.
  errorOf(parse(`/send USDC 5 to ${ADDR_A}`), new RegExp(`no USDC on SaveEZ.*Use ${C} instead`));
});

test("send without the slash: the owner's phrasings, and anything else goes to the model", () => {
  const team = parse(`send 1$ SPCX to ${ADDR_A}`);
  const f = intentOf(team);
  assert.deepEqual(f.params, { to: { kind: "typed_address" }, asset: "SPCX", amount: "1", unit: "usdc", from: "vault" });
  assert.doesNotMatch(JSON.stringify(f), /0x/i);
  assert.ok((team as { text: string }).text.includes(ADDR_A));
  assert.deepEqual(intentOf(parse("send $1 of NVDA to EZ-F87SDUQV")).params, { to: { kind: "id", id: "EZ-F87SDUQV" }, asset: "NVDA", amount: "1", unit: "usdc", from: "vault" });
  assert.deepEqual(intentOf(parse(`send 5 ${C} to @maria`)).params, { to: { kind: "id", id: "maria" }, asset: C, amount: "5", unit: "usdc", from: "wallet" });
  assert.deepEqual(intentOf(parse("Send $NVDA 5 to @maria")).params, { to: { kind: "id", id: "maria" }, asset: "NVDA", amount: "5", unit: "usdc", from: "vault" });
  assert.deepEqual(intentOf(parse(`send 5 ${C.toLowerCase()} to maria from vault`)).params, { to: { kind: "id", id: "maria" }, asset: C, amount: "5", unit: "usdc", from: "vault" });
  assert.deepEqual(intentOf(parse("SEND 2.5$ of googl to @maria.")).params, { to: { kind: "id", id: "maria" }, asset: "GOOGL", amount: "2.5", unit: "usdc", from: "vault" });
  // Caps still apply once the whole send parsed.
  errorOf(parse(`send 101 ${C} to @maria`), /at most 100/);
  // Not a full send: the model answers.
  for (const t of [
    "send money to my mom",
    `send 5 ${C}`,
    `send 5 ${C} to`,
    "send 5 XYZ to @maria",
    "send 5 NFLX to @maria",
    "send 5 USDC to @maria",
    "send 2.5$ of gold to @maria",
    `send 5 ${C} to @maria please`,
    `send 5 ${C} to @maria from bank`,
    `send 5 ${C} to ${ADDR_A} and ${ADDR_B}`,
    "send me the weekly research",
    `sending 5 ${C} to @maria`,
    `send 0 ${C} to @maria`,
  ])
    assert.equal(parse(t), null, t);
});

test("suggestAssets: held by value first, then borrowable, then invest only, max 4, filters", () => {
  const pos = positions({ TSLA: { idle: shares(1) }, AAPL: { idle: shares(0.1) }, NVDA: { collateral: shares(1) } });
  const all = suggestAssets("", { positions: pos });
  assert.equal(all.length, 4);
  // Tesla 381, NVIDIA 190, Apple 35.7: held by value, then the first borrowable alphabetically.
  assert.deepEqual(all.map((s) => s.ticker), ["TSLA", "NVDA", "AAPL", "GOOGL"]);
  assert.equal(all[0].held, "1 held");
  assert.equal(all[3].held, null);
  assert.deepEqual(suggestAssets("", { positions: pos, filter: "held" }).map((s) => s.ticker), ["TSLA", "NVDA", "AAPL"]);
  assert.deepEqual(suggestAssets("", { positions: pos, filter: "borrowable" }).map((s) => s.ticker), ["NVDA", "AAPL", "GOOGL", "SPCX"]);
  assert.ok(suggestAssets("", { positions: pos, filter: "borrowable" }).every((s) => s.borrowable));
  assert.deepEqual(suggestAssets("", { positions: pos, filter: "send" }).map((s) => s.ticker), [C, "TSLA", "NVDA", "AAPL"]);
  assert.deepEqual(suggestAssets("usd", { positions: pos, filter: "send" }).map((s) => s.ticker), [C]);
  assert.equal(suggestAssets("u", { positions: pos, filter: "send" })[0].ticker, C);
  assert.equal(suggestAssets("u", { positions: pos, filter: "send" })[0].name, CASH.name);
  // Prefix on ticker, name substring, aliases.
  assert.equal(suggestAssets("$nv", { positions: pos })[0].ticker, "NVDA");
  assert.deepEqual(suggestAssets("apple", { positions: pos }).map((s) => s.ticker), ["AAPL"]);
  assert.deepEqual(suggestAssets("silver", { positions: pos }).map((s) => s.ticker), ["SLV"]);
  assert.ok(suggestAssets("goog", { positions: pos }).some((s) => s.symbol === "GOOGL"));
  assert.ok(suggestAssets("soft", { positions: pos }).some((s) => s.symbol === "MSFT"));
  // Only vault assets are ever suggested: no other Robinhood token, no old crypto or gold tokens.
  for (const q of ["btc", "eth", "gold", "nflx"]) assert.deepEqual(suggestAssets(q, { positions: pos }), [], q);
  // One letter matches the start of a ticker or of a word in the name, so "m" gives META, MSFT, MSTR
  // and MU (not Amazon or AMD); "n" gives NVIDIA first (borrowable), then the Nasdaq-100 ETF.
  assert.deepEqual(suggestAssets("m", { positions: positions() }).map((s) => s.ticker), ["META", "MSFT", "MSTR", "MU"]);
  assert.deepEqual(suggestAssets("n", { positions: positions() }).map((s) => s.ticker), ["NVDA", "QQQ"]);
  assert.deepEqual(suggestAssets("zzz", { positions: pos }), []);
  assert.deepEqual(suggestAssets("Н", { positions: pos }), []);
  assert.equal(all[0].icon, "TSLA");
});

test("the ask chips use real balances when info is passed", () => {
  const w = parse("/withdraw", { held: [], info: info() });
  assert.ok(w && w.kind === "ask");
  // Cash first, then Tesla 762, NVIDIA 190, Apple 35.7.
  assert.deepEqual(w.chips.map((c) => c.text), [`/withdraw ${C}`, "/withdraw $TSLA", "/withdraw $NVDA", "/withdraw $AAPL"]);
  const u = parse("/unlock", { held: [], info: info({ positions: positions({ NVDA: { collateral: shares(1) }, AAPL: { idle: shares(1) } }) }) });
  assert.ok(u && u.kind === "ask");
  assert.deepEqual(u.chips.map((c) => c.text), ["/unlock $AAPL", "/unlock $NVDA"]);
});
