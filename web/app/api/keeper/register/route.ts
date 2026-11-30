import { createPublicClient, http, type Address } from "viem";
import { routerAbi } from "@/lib/abis";
import { ADDR, ASSETS, CASH, IS_DEPLOYED } from "@/lib/contracts";
import { CHAIN, RPC_URL } from "@/lib/network";
import { readBody } from "@/lib/server/agent/http";
import { configured, db, isWallet, json, notConfigured } from "@/lib/server/backend";
import { MIN_BOT_PLAN_USDC } from "@/lib/server/keeper";

/**
 * Tell the SaveEZ keeper about a recurring plan, so it runs the buys on time.
 * No sign-in needed: the plan itself on the blockchain is the proof. The row is stored only if
 * that wallet really has a plan for that asset and lets the keeper run it (SipRouter v2 keeperAllowed),
 * and the bot re-checks the chain (canExecute, price, approval) before every buy.
 * Robustness (audit D-W-12): the body is capped at 1 KB, and a failed chain read answers a plain 503
 * instead of a generic 500. Without the account database it answers "not configured" before any
 * work; with it, proxy.ts rate-limits /api.
 */
export async function POST(request: Request) {
  if (!configured()) return notConfigured();
  if (!IS_DEPLOYED) return json({ error: "SaveEZ is not deployed on this network yet." }, 503);
  const raw = await readBody(request, 1024);
  if (!raw.ok) return json({ error: raw.error }, raw.status);
  let body: { wallet?: unknown; asset?: unknown } | null = null;
  try {
    body = JSON.parse(raw.text) as { wallet?: unknown; asset?: unknown } | null;
  } catch {
    body = null;
  }
  const wallet = body && typeof body === "object" ? body.wallet : undefined;
  const asset = body && typeof body === "object" ? body.asset : undefined;
  if (!isWallet(wallet) || !isWallet(asset)) return json({ error: "Wallet and asset addresses are needed." }, 400);
  if (!ASSETS.some((a) => a.token.toLowerCase() === asset.toLowerCase())) return json({ error: "Unknown asset." }, 400);

  const pub = createPublicClient({ chain: CHAIN, transport: http(process.env.KEEPER_RPC_URL || RPC_URL, { timeout: 8000 }) });
  let plan: readonly [Address, bigint, number, number, number, number, number, number];
  let keeperAllowed: boolean;
  try {
    [plan, keeperAllowed] = await Promise.all([
      // SipRouter v2 planOf: stock, usdcPerBuy, interval, nextBuyAt, maxSlippageBps, buysLeft, runsDone, lastBuyAt.
      pub.readContract({ address: ADDR.router, abi: routerAbi, functionName: "planOf", args: [wallet as Address, asset as Address] }) as Promise<
        readonly [Address, bigint, number, number, number, number, number, number]
      >,
      pub.readContract({ address: ADDR.router, abi: routerAbi, functionName: "keeperAllowed", args: [wallet as Address] }) as Promise<boolean>,
    ]);
  } catch (e) {
    console.error("keeper register: chain read failed:", e instanceof Error ? e.name : "error");
    return json({ error: "Could not read the plan on the network right now. Try again in a minute." }, 503);
  }
  if (plan[1] === 0n) return json({ error: "No recurring plan for this wallet and asset." }, 404);
  // Dust plans are not run by the bot (audit W-02); the owner can still run them on the Invest page.
  if (plan[1] < MIN_BOT_PLAN_USDC) return json({ error: `The SaveEZ keeper only runs plans of at least 1 ${CASH.symbol} per buy. You can still run smaller ones yourself.` }, 400);
  // The wallet switched the keeper off (SipRouter.setKeeperAllowed(false)), or this network has no keeper.
  if (!keeperAllowed) return json({ error: "The SaveEZ keeper is switched off for this wallet, so it will not run these buys. Switch it on in Invest, or run the buys yourself." }, 409);

  const { error } = await db()
    .from("recurring_plans")
    .upsert({ wallet: wallet.toLowerCase(), asset: asset.toLowerCase() }, { onConflict: "wallet,asset" });
  if (error) return json({ error: "Could not save." }, 500);
  return json({ ok: true });
}
