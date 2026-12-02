import { ASSETS, BORROW_FEE_BPS, EARN_FEE_BPS, SIP_FEE_BPS } from "../contracts.ts";
import { fmtPct } from "../format.ts";
import { CASH, NETWORK_NAME, IS_TESTNET } from "../network.ts";
import { ASSET_SYMBOLS, CARD_CAP_USDC, CASH_SYMBOL, GIFT_BOXES, SEND_CAP_USDC, type ActionName } from "./intent.ts";

/**
 * Tool definitions sent to the model (JSON Schema, strict). They mirror the zod schemas in
 * intent.ts, which are what actually decide: the API's strict mode is a first filter, never the check.
 * Cash is USDG (lib/network.ts CASH); the `usdc` property names are kept for compatibility and hold USDG.
 */

type JsonSchema = Record<string, unknown>;
export type ToolDef = { name: string; description: string; strict: true; input_schema: JsonSchema };

const C = CASH_SYMBOL;

/** An object schema. Every property is required unless named in `optional`. */
const obj = (properties: Record<string, JsonSchema>, optional: string[] = []): JsonSchema => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
  additionalProperties: false,
});
const asset = { type: "string", enum: ASSET_SYMBOLS, description: "Ticker of one of the SaveEZ vault assets listed in the instructions." };
const assetOrCash = { type: "string", enum: [C, ...ASSET_SYMBOLS], description: `Ticker of a SaveEZ vault asset from the instructions, or "${C}" for cash.` };
const usdc = { type: "string", description: `${C} amount as a plain decimal, for example "20" or "12.5". At most ${CARD_CAP_USDC}.` };
const assetAmountProps = {
  asset,
  amount: { type: "string", description: 'A plain decimal: "50" with unit percent means half of what is free in the vault.' },
  unit: { type: "string", enum: ["percent", "tokens", "usdc"], description: `"usdc" means a ${C} value.` },
};
const assetAmount = obj(assetAmountProps);
const sellAccount = (what: string) => ({ type: "string", enum: ["vault", "wallet"], description: what });
const sellFrom = sellAccount("Where the tokens are: \"vault\" (the default) or \"wallet\". Use what the person said.");
const sellCashTo = sellAccount(`Where the ${C} goes: the person's own "vault" or "wallet". Leave it out to use the same place as from.`);

export const READ_TOOL_NAMES = ["get_portfolio", "get_loan", "get_prices", "get_weekly_view", "explain"] as const;
export type ReadToolName = (typeof READ_TOOL_NAMES)[number];
/**
 * Topics for explain. "testnet" is the "what is real here" topic: the key is kept because the agent API
 * (lib/server/agent) names it, but its text now describes Robinhood Chain mainnet (there is no test network).
 */
export const EXPLAIN_TOPICS = ["fees", "borrowing", "selling", "recurring_buys", "vault", "testnet", "gifts", "earn", "sending"] as const;
export type ExplainTopic = (typeof EXPLAIN_TOPICS)[number];

export const READ_TOOLS: ToolDef[] = [
  {
    name: "get_portfolio",
    description: `The person's own balances: wallet ${C}, idle ${C} in the vault, ${C} earning interest (with interest and fee so far), each asset in their vault (free and locked) with its value, loans, health and recurring plans. Read only.`,
    strict: true,
    input_schema: obj({}),
  },
  { name: "get_loan", description: "One loan: amount owed, SaveEZ fee owed, health, borrow limit use, the price fall it survives and the liquidation price. Read only.", strict: true, input_schema: obj({ asset }) },
  {
    name: "get_prices",
    description: `Prices of up to 6 SaveEZ vault assets from the Chainlink feeds on ${NETWORK_NAME}, with the time of the last update. Stock feeds hold their last price while the market is closed. Read only.`,
    strict: true,
    input_schema: obj({ assets: { type: "array", items: asset } }),
  },
  {
    name: "get_weekly_view",
    description: 'The general view from the latest APPROVED SaveEZ weekly research report, with its date. asset "all" gives the view on every researched asset. General research, not personal advice.',
    strict: true,
    input_schema: obj({ asset: { type: "string", enum: [...ASSET_SYMBOLS, "all"] } }),
  },
  { name: "explain", description: 'SaveEZ\'s own explanation of a topic (fees, how borrowing works, earning interest, and so on). Topic "testnet" answers "what is real here".', strict: true, input_schema: obj({ topic: { type: "string", enum: EXPLAIN_TOPICS } }) },
];

const PREPARE = "Only prepares a card: the person checks it and signs in their own wallet. Nothing is sent until then.";

export const ACTION_TOOLS: (ToolDef & { name: ActionName })[] = [
  { name: "buy", description: `Prepare a one-time buy of a SaveEZ vault asset with ${C} from the person's wallet into their own vault. No fee. ${PREPARE}`, strict: true, input_schema: obj({ asset, usdc }) },
  {
    name: "recurring_buy",
    description: `Prepare a recurring buy plan of a SaveEZ vault asset from the person's wallet. It runs a set number of buys (1 to 520), then ends by itself. ${fmtPct(SIP_FEE_BPS)} fee on each buy. The whole plan (amount x buys) must be at most ${CARD_CAP_USDC} ${C}. Ask how many buys if the person did not say.`,
    strict: true,
    input_schema: obj({
      asset,
      usdc: { ...usdc, description: `${C} per buy.` },
      every: { type: "string", enum: ["weekly", "every_2_weeks", "every_4_weeks"] },
      buys: { type: "integer", description: "How many buys the plan runs before it ends by itself: a whole number from 1 to 520 (for example 4, 12, 26 or 52)." },
    }),
  },
  { name: "cancel_plan", description: "Prepare cancelling the person's recurring plan for one asset.", strict: true, input_schema: obj({ asset }) },
  {
    name: "sell",
    description: `Prepare selling a SaveEZ vault asset now at market for ${C}. Amount is a percent of what is available where the tokens are ("50" percent = half; what open sell orders hold is not available), a number of tokens (unit tokens, for example "2" for 2 shares), or a ${C} value. More than is available is refused: the person cancels orders first. The ${C} only goes to the person's own vault or wallet. No SaveEZ fee. Selling pauses while the market is closed. ${PREPARE}`,
    strict: true,
    input_schema: obj({ ...assetAmountProps, from: sellFrom, cash_to: sellCashTo }, ["from", "cash_to"]),
  },
  {
    name: "limit_sell",
    description: `Prepare a limit sell order: sell all of the amount once the price reaches at least price ${C} per share (all or nothing). Amount is a percent of what is available where the tokens are (what other open orders hold is not available), or a number of tokens. expires_days 1 to 365, or leave it out for no expiry. Until it fills or is cancelled, the order holds its amount: it is not available to sell, withdraw or lock. No SaveEZ fee. ${PREPARE}`,
    strict: true,
    input_schema: obj(
      {
        asset,
        amount: { type: "string", description: 'A plain decimal: "50" with unit percent means half, "2" with unit tokens means 2 shares.' },
        unit: { type: "string", enum: ["percent", "tokens"] },
        price: { type: "string", description: `The lowest ${C} per share the person accepts, as a plain decimal, for example "400".` },
        from: sellFrom,
        cash_to: sellCashTo,
        expires_days: { type: "integer", description: "Days until the order expires, 1 to 365. Leave it out for no expiry." },
      },
      ["from", "cash_to", "expires_days"],
    ),
  },
  {
    name: "cancel_order",
    description: `Prepare cancelling the person's open limit sell orders for one asset, or asset "all" for every open order.`,
    strict: true,
    input_schema: obj({ asset: { type: "string", enum: [...ASSET_SYMBOLS, "all"] } }),
  },
  {
    name: "withdraw",
    description: `Prepare taking an asset, or idle ${C} ("${C}"), out of the person's vault to their own connected wallet. For ${C}, unit tokens and usdc mean the same; percent is of the idle ${C}.`,
    strict: true,
    input_schema: obj({ ...assetAmountProps, asset: assetOrCash }),
  },
  {
    name: "borrow",
    description: `Prepare borrowing ${C} against locked collateral. asset "all_collateral" (use it when the person does not name one stock) splits one amount across every locked stock so each loan has the same safety, in one signature; or name one stock marked "can borrow against it". risk is the person's chosen level: low, mid or high (use mid only if they did not say); no loan ends past that level. Each stock is its own loan at Morpho: say so. Set lock_free_stock true ONLY when the person asked to lock free stock as needed ("and lock what is needed"); never otherwise. Stocks whose price is paused are left out. While prices are from the last market close (weekends), High is off and new borrowing is capped at Mid. ${PREPARE}`,
    strict: true,
    input_schema: obj(
      {
        asset: { type: "string", enum: [...ASSET_SYMBOLS, "all_collateral"] },
        usdc,
        risk: { type: "string", enum: ["low", "mid", "high"] },
        lock_free_stock: { type: "boolean", description: "True only when the person asked to lock just enough free stock in the same step." },
      },
      ["lock_free_stock"],
    ),
  },
  {
    name: "repay",
    description: `Prepare repaying a loan from the person's wallet. asset "every_loan" repays across all loans, the riskiest first, counting each loan's SaveEZ fee (paid first). all=true repays everything owed (then usdc is "0"). Never blocked, even while a price is paused. No card limit.`,
    strict: true,
    input_schema: obj({ asset: { type: "string", enum: [...ASSET_SYMBOLS, "every_loan"] }, usdc: { type: "string", description: `${C} to repay, or "0" when all is true.` }, all: { type: "boolean" } }),
  },
  {
    name: "lock",
    description: `Prepare locking free assets in the person's vault as collateral (needed before borrowing against them), in one signature. Only assets that can be borrowed against. asset "weakest" means the stock whose loan is weakest. more lists up to 4 further assets to lock at the same time. Amount is a percent of what is free, a number of tokens, or a ${C} value.`,
    strict: true,
    input_schema: obj({ ...assetAmountProps, asset: { type: "string", enum: [...ASSET_SYMBOLS, "weakest"] }, more: { type: "array", items: assetAmount } }, ["more"]),
  },
  {
    name: "unlock",
    description: `Prepare unlocking collateral back to free assets in the person's vault. Refused if the loan against it would become unsafe. Amount is a percent of what is locked, a number of tokens, or a ${C} value.`,
    strict: true,
    input_schema: assetAmount,
  },
  {
    name: "rebalance",
    description: `Prepare moving part of the person's weakest loan to their other loans with room, in one signature: it borrows on the other stocks to their own wallet and repays the weakest loan with it, so the wallet ends where it started. usdc is how much to move; leave it out to even the loans out. Only while every loan's price is available. It contains a borrow, so it follows borrow's rules. ${PREPARE}`,
    strict: true,
    input_schema: obj({ usdc }, ["usdc"]),
  },
  {
    name: "earn",
    description: `Prepare putting idle ${C} to work earning interest in the person's own vault (${C} already in the vault first, the rest from their wallet). Variable interest, not guaranteed. ${fmtPct(EARN_FEE_BPS)} a year fee, only from interest. ${PREPARE}`,
    strict: true,
    input_schema: obj({ usdc }),
  },
  {
    name: "stop_earning",
    description: `Prepare taking earning ${C} back to the person's own wallet. usdc "all" takes everything with its interest; otherwise a ${C} amount.`,
    strict: true,
    input_schema: obj({ usdc: { type: "string", description: `A ${C} amount, or "all".` } }),
  },
  {
    name: "gift",
    description: `Prepare a stock gift box for another SaveEZ user, named by the SaveEZ ID (EZ-XXXXXXXX) or username the person typed in their message. Never an address. box one_stock needs asset. The ${C} waits in the gift box until they open it. ${PREPARE}`,
    strict: true,
    input_schema: obj({ recipient_id: { type: "string" }, usdc, box: { type: "string", enum: [...GIFT_BOXES] }, asset }, ["asset"]),
  },
  {
    name: "send",
    description: `Prepare sending ${C} or an asset to someone else, at most ${SEND_CAP_USDC} ${C} in value. to is {kind:"id", id} with the SaveEZ ID or username the person typed in this message, or {kind:"typed_address"} when the person typed a 0x address in this message (you never write the address; the app reads it from their message). from is "wallet" or "vault" (use "wallet" for ${C} unless they said vault; "vault" for assets). Sends cannot be undone. ${PREPARE}`,
    strict: true,
    input_schema: obj({
      to: {
        anyOf: [obj({ kind: { type: "string", enum: ["id"] }, id: { type: "string" } }), obj({ kind: { type: "string", enum: ["typed_address"] } })],
      },
      asset: assetOrCash,
      amount: { type: "string", description: 'A plain decimal, for example "5".' },
      unit: { type: "string", enum: ["tokens", "usdc"] },
      from: { type: "string", enum: ["wallet", "vault"] },
    }),
  },
];

export const ALL_TOOLS: ToolDef[] = [...READ_TOOLS, ...ACTION_TOOLS];
export const isActionTool = (name: string) => ACTION_TOOLS.some((t) => t.name === name);

const KIND_LABEL: Record<string, string> = { stock: "stock", fund: "ETF" };

/** The asset list for the instructions: tickers and names only, never token addresses. */
export const ASSET_LIST = ASSETS.map((a) => `${a.symbol} = ${a.name} (${KIND_LABEL[a.kind] ?? a.kind}${a.borrowable ? ", can borrow against it" : ", invest only"})`).join("\n");

const fee = (bps: bigint) => fmtPct(bps);

/** SaveEZ's own wording, from the fee rules in CLAUDE.md and README.md. Trusted text. */
export const EXPLANATIONS: Record<ExplainTopic, string> = {
  fees: [
    "SaveEZ charges three small fees, each fixed when the contracts were deployed and capped in code at 0.2%. Nobody can change them.",
    `1. Recurring buys: ${fee(SIP_FEE_BPS)} of the ${C} each recurring buy or payday share puts into an asset. One-time buys are free.`,
    `2. Borrowing: ${fee(BORROW_FEE_BPS)} a year on the amount you owe, built up by the second and paid when you repay, before the loan. You receive the full amount you borrow. If a loan is liquidated, the unpaid fee is dropped.`,
    `3. Earning interest on idle ${C}: ${fee(EARN_FEE_BPS)} a year of the amount earning, taken only out of the interest.`,
    "SaveEZ never charges salary paid out and never takes money from a vault or from collateral. The lending market charges its own variable interest on loans. Network gas is paid in ETH by your wallet.",
  ].join("\n"),
  borrowing: [
    `You borrow ${C} against assets in your own vault through an existing Morpho market on ${NETWORK_NAME}; SaveEZ is not a lender. Only assets with a lending market with ${IS_TESTNET ? "test money" : "real money"} in it can back a loan.`,
    "You lock some of an asset as collateral, then borrow. Health is the liquidation limit divided by what you owe: 1.00 is the liquidation line, higher is safer.",
    "Each stock is its own loan at Morpho. One borrow can be split across all your locked stocks so each loan has the same safety, in one signature, but collateral in one stock never protects a loan against another. Watch your weakest loan: it is liquidated first. You can move part of the weakest loan to the others, or lock more of that stock.",
    "A stock whose price is paused by the issuer is left out of new borrowing. While prices are from the last market close (weekends and holidays), new borrowing is capped at Mid risk. Repaying and unlocking what the loan allows always work.",
    "Risk levels: low borrows up to 30% of the liquidation limit (survives about a 70% price fall), mid up to 50%, high up to 65%. Your vault's own safety cap is 50% unless you raise it.",
    "If prices fall far enough, part of the collateral can be sold to repay the loan. Repaying is manual and there is no forced repayment.",
    "The market can only lend what lenders have put in, so a large loan may not be possible right now.",
    "Borrowing instead of selling keeps your position. Every payday share can add more collateral, so a loan can get safer over time.",
  ].join("\n"),
  selling: [
    `You can sell a vault asset for ${C} on the Sell page or with a card from the assistant. There is no SaveEZ fee; the exchange's own pool fee is part of the price.`,
    `Sell now sells at the market price, with a guaranteed minimum: the reference price minus the pool fee minus a 1% price limit. The ${C} goes to your own vault or wallet, nothing else.`,
    "A limit sell order sells everything in the order once the price reaches yours (all or nothing). Until it fills or you cancel it, the order holds its amount, the way an exchange does: your balance shows Total, In open orders and Available, and you can only sell, withdraw or lock what is Available. To use held tokens, cancel the order first (one tap). The SaveEZ keeper fills it for you, unless you switch the keeper off; you can cancel it any time, and it can expire after up to 365 days.",
    "Your first sale from your vault switches selling on for your vault. It lets the SaveEZ sell contract take free stock out of your vault only to sell it, when you sell or an order fills. Stock locked for a loan is never sold. You can switch it off on the Sell page at any time.",
    "Selling pauses while the market is closed (weekends and holidays) or while the issuer pauses the price. Withdrawing always works.",
    `You could also borrow ${C} against an asset that can back a loan, and keep the position.`,
  ].join("\n"),
  recurring_buys: `A recurring buy takes the same amount from your wallet on a schedule (weekly, every 2 or 4 weeks, at 11:00 New York time) and buys into your vault. ${fee(SIP_FEE_BPS)} fee on each buy. You choose how many buys it runs (1 to 520); after the last one the plan stops by itself, and you can cancel it any time. Your wallet approves exactly what your plans still need: each plan's amount times its buys left. The SaveEZ keeper runs each buy when it is due; it can only buy what the plan says, into your own vault. You can switch the keeper off on the Invest page and run buys yourself or let an executor you approve run them. If a stock's reference price is too old (its market is closed) or the network is paused, the buy waits up to half an interval. After that this buy is skipped and the plan goes on with the next one.`,
  vault: "Every person has one vault contract that only they control. No admin can move money out of it. Buys land there as free (not locked) assets; you lock them yourself if you want to borrow.",
  testnet: [
    IS_TESTNET
      ? `SaveEZ runs on ${NETWORK_NAME} (an Ethereum layer 2 test network) with test money: ${C} (${CASH.name}) is the cash, and the assets are SaveEZ test tokens (tAAPL and others) that stand in for Robinhood stock and ETF tokens. None of it has real value. Get free ${C} from the faucet on Home or Invest, and free test ETH for gas from Robinhood's testnet faucet.`
      : `SaveEZ runs on ${NETWORK_NAME} (an Ethereum layer 2 network) with real money: ${C} (${CASH.name}) is the cash, and the assets are real Robinhood stock and ETF tokens. There is no test network: every transaction is real.`,
    `SaveEZ's vaults offer ${ASSETS.length} of those tokens. Other Robinhood tokens are listed on the Markets page.`,
    "Network gas is paid in ETH. Prices come from Chainlink feeds, which hold their last price while the stock market is closed.",
  ].join("\n"),
  gifts: `A gift box holds the sender's ${C} until the recipient opens it, then buys one stock, a chosen mix, a surprise mix or a research pick into the recipient's own vault. The sender can take it back until it is opened. You can send one from the Gifts page, or ask the assistant for a card to the person's SaveEZ ID or username and confirm it in your wallet.`,
  earn: [
    `Idle ${C} in your own vault can earn interest from an outside lending vault.`,
    `Putting ${C} to work uses ${C} already in your vault first, then takes the rest from your wallet. It stays in your vault's name only.`,
    `Interest is variable and not guaranteed. ${fee(EARN_FEE_BPS)} a year SaveEZ fee, taken only out of the interest, never from what you put in.`,
    "You can take it back any time: all of it with its interest, or part of it, to your wallet.",
  ].join("\n"),
  sending: `You can send ${C} or an asset to another person: to their SaveEZ ID or username, or to a 0x address you type yourself. At most ${SEND_CAP_USDC} ${C} in value per card. Stock sent to a SaveEZ user goes into their own vault; stock sent to a plain address leaves SaveEZ. Sends cannot be undone, so check the name or the full address before you confirm.`,
};
