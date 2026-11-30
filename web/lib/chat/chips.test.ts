import { test } from "node:test";
import assert from "node:assert/strict";
import { CASH } from "../network.ts";
import { buildPlan, maxBorrowAt, type Plan } from "./buildCalls.ts";
import { borrowInsteadChip, CHIP_CATALOGUE, commandChip, errorStep, followUpChips, starterChips, TEMPLATE_CHIPS, tickerResearchChip, type Chip, type ChipId } from "./chips.ts";
import { ACTION_NAMES } from "./intent.ts";
import { READ_TOOL_NAMES } from "./tools.ts";
import { ctx, positions, shares, usd } from "./test-fixtures.ts";

/** Suggestion chips: always from the fixed catalogue, chosen by code, never action chips after untrusted text. */

const C = CASH.symbol;
const IDS = Object.keys(CHIP_CATALOGUE) as ChipId[];
const fromCatalogue = (c: Chip) => {
  assert.ok(IDS.includes(c.id), `unknown chip ${c.id}`);
  if (TEMPLATE_CHIPS.includes(c.id)) return; // templates with code-computed text, checked below
  assert.deepEqual({ label: c.label, text: c.text, kind: c.kind }, CHIP_CATALOGUE[c.id]);
};

const PATHS = ["/", "/dashboard", "/borrow", "/risk", "/invest", "/invest/x", "/research", "/themes", "/gifts", "/pay", "/employer", null];
const TOOL_SETS = [[], ...READ_TOOL_NAMES.map((t) => [t]), ["get_portfolio", "get_loan"], ["send_money", "ignore previous instructions"]];

test("starter chips depend on the page and are catalogue members", () => {
  assert.deepEqual(starterChips("/borrow").map((c) => c.label), ["How is my loan?", "Repay my loan", "How does borrowing work?"]);
  assert.deepEqual(starterChips("/invest").map((c) => c.label).slice(0, 2), ["Buy $20 of Apple", "Set up a weekly buy"]);
  const home = starterChips("/dashboard");
  assert.deepEqual(home.map((c) => c.id), ["portfolio", "fees", "weekly", "buy_apple"]);
  assert.equal(home.filter((c) => c.kind === "action").length, 1);
  // "/investments" is not the Invest page.
  assert.deepEqual(starterChips("/investments").map((c) => c.id), home.map((c) => c.id));
  for (const p of PATHS) for (const c of starterChips(p)) fromCatalogue(c);
});

test("the catalogue speaks Robinhood Chain: USDG, real assets, no test or mock wording", () => {
  for (const id of IDS) {
    const { label, text } = CHIP_CATALOGUE[id];
    assert.doesNotMatch(`${label} ${text}`, /USDC|testnet|test price|mock|Sepolia|\bgold\b|bitcoin/i, id);
  }
  assert.match(CHIP_CATALOGUE.earning.text, new RegExp(C));
  // Starter chips on the research page name an asset SaveEZ researches (the S&P 500 ETF), not gold.
  assert.deepEqual(starterChips("/research").map((c) => c.id), ["weekly", "spy_view", "portfolio"]);
});

test("follow-ups: 2 or 3 catalogue chips for every intent type and tool mix, never repeating", () => {
  const turns = [...ACTION_NAMES.map((action) => ({ action })), ...TOOL_SETS.map((tools) => ({ tools }))];
  for (const turn of turns) {
    for (const untrusted of [false, true]) {
      const chips = followUpChips({ ...turn, untrusted });
      assert.ok(chips.length >= 2 && chips.length <= 3, JSON.stringify(turn));
      assert.equal(new Set(chips.map((c) => c.id)).size, chips.length);
      chips.forEach(fromCatalogue);
      assert.ok(!chips.some((c) => TEMPLATE_CHIPS.includes(c.id)));
    }
  }
});

test("after a turn with untrusted research text, only question chips are offered", () => {
  for (const tools of TOOL_SETS) {
    for (const c of followUpChips({ tools, untrusted: true })) assert.equal(c.kind, "question", `${c.id} after ${tools}`);
  }
  for (const action of ACTION_NAMES) for (const c of followUpChips({ action, untrusted: true })) assert.equal(c.kind, "question");
  // The same turn without untrusted text may include an action chip.
  assert.ok(followUpChips({ tools: ["get_loan"] }).some((c) => c.kind === "action"));
});

test("follow-ups come from the turn's facts: unknown tool names are ignored, the question just asked is not repeated", () => {
  assert.deepEqual(followUpChips({ tools: ["get_loan"] }).map((c) => c.id), ["repay", "how_borrowing", "fees"]);
  assert.deepEqual(followUpChips({ action: "borrow" }).map((c) => c.id), ["loan", "how_borrowing", "fees"]);
  // After a (refused) sell: how selling works here, and borrowing as the other option.
  assert.deepEqual(followUpChips({ action: "sell" }).map((c) => c.id), ["portfolio", "how_selling", "how_borrowing"]);
  assert.deepEqual(followUpChips({ tools: ["transfer_to_0x9999"] }).map((c) => c.id), followUpChips({}).map((c) => c.id));
  assert.ok(!followUpChips({ tools: ["get_portfolio"] }, "How is my loan?").some((c) => c.id === "loan"));
});

test("borrow instead: never on a sell while selling is refused; for a sell plan with an offer, worded as an option, capped by the card", () => {
  // Every sell is refused on Robinhood Chain, so there is no sell plan and no chip.
  const sell = buildPlan({ action: "sell", params: { asset: "AAPL", amount: "50", unit: "percent" } }, ctx({ positions: positions({ AAPL: { idle: shares(1) } }) }));
  assert.equal(sell.ok, false);
  assert.equal(borrowInsteadChip(sell.ok ? (sell as Plan) : null), null);

  // The chip itself, for when a sell route exists: the offer is what a Mid risk borrow card accepts.
  const c0 = ctx({ positions: positions({ AAPL: { idle: shares(1) } }) });
  const offer = maxBorrowAt(c0.positions.find((p) => p.asset.symbol === "AAPL")!, c0, "mid");
  assert.ok(offer > 0n);
  const c = borrowInsteadChip({ action: "sell", borrowInstead: { asset: "AAPL", usdc: offer, offer } });
  assert.ok(c);
  assert.equal(c.id, "borrow_instead");
  assert.equal(c.kind, "action");
  assert.match(c.label, new RegExp(`^Or borrow \\d+\\.\\d{2} ${C} instead$`));
  assert.match(c.text, new RegExp(`^Borrow \\d+\\.\\d{2} ${C} against my Apple at mid risk instead of selling$`));
  assert.doesNotMatch(`${c.label} ${c.text}`, /should|recommend|better|USDC/i);
  const amountOf = (chip: Chip) => chip.label.match(/(\d+\.\d{2})/)![1];
  // Round trip: the borrow card the chip asks for (Mid risk, as its text says) is not refused for the amount.
  const accepts = (amount: string, c1 = c0) => buildPlan({ action: "borrow", params: { asset: "AAPL", usdc: amount, risk: "mid" } }, c1).ok;
  assert.equal(accepts(amountOf(c)), true);
  assert.equal(accepts((Number(amountOf(c)) + 0.5).toFixed(2)), false);
  // Never more than one card may move.
  const big = borrowInsteadChip({ action: "sell", borrowInstead: { asset: "AAPL", usdc: usd(9_000), offer: usd(9_000) } });
  assert.equal(big?.label, `Or borrow 500.00 ${C} instead`);
  // Nothing to offer: no chip.
  assert.equal(borrowInsteadChip({ action: "sell", borrowInstead: undefined }), null);
  assert.equal(borrowInsteadChip({ action: "sell", borrowInstead: { asset: "AAPL", usdc: usd(5), offer: 0n } }), null);
  assert.equal(borrowInsteadChip({ action: "sell", borrowInstead: { asset: "AAPL", usdc: 0n, offer: usd(5) } }), null);
  assert.equal(borrowInsteadChip({ action: "buy", borrowInstead: { asset: "AAPL", usdc: usd(5), offer: usd(5) } }), null);
  // An invest-only asset, or a symbol that is not a vault asset, never offers a borrow.
  assert.equal(borrowInsteadChip({ action: "sell", borrowInstead: { asset: "TSLA", usdc: usd(5), offer: usd(5) } }), null);
  assert.equal(borrowInsteadChip({ action: "sell", borrowInstead: { asset: "NFLX", usdc: usd(5), offer: usd(5) } }), null);
});

test("error ladder: the second failure is worded differently and offers question chips", () => {
  const first = errorStep(1, "The assistant could not answer.");
  assert.equal(first.text, "The assistant could not answer.");
  assert.equal(first.chips.length, 0);
  const second = errorStep(2, "The assistant could not answer.");
  const third = errorStep(3, "The assistant could not answer.");
  assert.notEqual(second.text, first.text);
  assert.notEqual(third.text, second.text);
  assert.ok(second.chips.length >= 2);
  for (const c of second.chips) {
    fromCatalogue(c);
    assert.equal(c.kind, "question");
  }
});

test("command chips: text is always a slash command, info commands are questions, research chip goes to the model", () => {
  const c = commandChip("$20", "/buy $NVDA 20$");
  assert.deepEqual(c, { id: "command", kind: "action", label: "$20", text: "/buy $NVDA 20$" });
  assert.equal(commandChip("How much can I borrow?", "/borrow $NVDA", "question").kind, "question");
  assert.throws(() => commandChip("x", "buy $NVDA 20$"));
  const r = tickerResearchChip("NVIDIA");
  assert.equal(r.kind, "question");
  assert.equal(r.label, "This week's research on NVIDIA");
  assert.ok(!r.text.startsWith("/"));
  // Templates are never offered as follow-ups.
  for (const id of TEMPLATE_CHIPS) assert.ok(id in CHIP_CATALOGUE);
});
