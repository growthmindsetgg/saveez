import { createPublicClient, http } from "viem";
import { configured, db, json, needSignIn, notConfigured, sessionWallet } from "@/lib/server/backend";
import { ADDR, DEPLOYMENT } from "@/lib/contracts";
import { CHAIN, RPC_URL } from "@/lib/network";
import { geoGuard } from "@/lib/server/geo";
import { researchFlags } from "@/lib/research/flags";
import { RESEARCH_PAYMENTS_ON, paymentConfig, processPayment, saveezContracts } from "@/lib/research/access/pay";
import { isPurpose } from "@/lib/research/access/prices";
import { supabaseAccessStore } from "@/lib/research/access/store";

/**
 * POST /api/research/access/pay, body: { txHash, purpose: "weekly-single" | "monthly" }.
 * Would read the receipt of a cash-token (USDG) payment to the research treasury, check it, store the
 * hash once and grant a Monday credit or monthly plan time. Read only on chain: the server holds no
 * key and sends nothing.
 *
 * SWITCHED OFF, by design: RESEARCH_PAYMENTS_ON is false in code (lib/research/access/pay.ts), so this
 * route refuses before reading anything and can never check or grant a real-money payment.
 */
function chainReader() {
  return createPublicClient({ chain: CHAIN, transport: http(process.env.RESEARCH_RPC_URL || RPC_URL) });
}

export async function POST(request: Request) {
  if (!RESEARCH_PAYMENTS_ON) return json({ error: "Research payments are switched off." }, 403);
  // Jurisdiction check (lib/server/geo.ts) before anything that could take a payment.
  const blocked = geoGuard(request);
  if (blocked) return blocked;
  if (!configured()) return notConfigured();
  const wallet = await sessionWallet(request);
  if (!wallet) return needSignIn();
  if (!researchFlags().paywallEnabled) return json({ error: "The weekly report is a free beta while the paywall is off, so no payment is needed." }, 403);
  // The treasury may not be any SaveEZ contract (payroll, router, vaults and so on).
  const cfg = paymentConfig(process.env, ADDR.usdc, saveezContracts(DEPLOYMENT));
  if (!cfg) return json({ error: "Research payments are not set up yet." }, 503);

  const body = ((await request.json().catch(() => null)) ?? {}) as { txHash?: unknown; purpose?: unknown };
  if (typeof body.txHash !== "string" || !isPurpose(body.purpose)) return json({ error: "Send a transaction hash and what it pays for." }, 400);

  const result = await processPayment({
    txHash: body.txHash,
    wallet,
    purpose: body.purpose,
    reader: chainReader(),
    cfg,
    store: supabaseAccessStore(db),
    now: new Date(),
  });
  if (!result.ok) return json({ error: result.error }, result.status);
  return json({ entitlement: result.entitlement, amountUsdc: result.amountUsdc, summary: result.summary });
}
