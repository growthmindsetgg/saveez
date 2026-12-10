import { createPublicClient, http, zeroAddress } from "viem";
import { factoryAbi } from "@/lib/abis";
import { ADDR, ASSETS } from "@/lib/contracts";
import { CHAIN, RPC_URL } from "@/lib/network";
import { json } from "@/lib/server/backend";
import { BuyBody } from "@/lib/server/aggregator/buy-body";
import { buildBestBuyTx, normaliseTicker, pinnedByAddress, pinnedBySymbol, ROBINHOOD, type Address } from "@/lib/server/aggregator";
import { buyEnabled } from "@/lib/server/aggregator/buy-gate";
import { appCanBuild } from "@/lib/server/aggregator/onchain";
import { BUY_RULES, errorReply, marketLimit } from "@/lib/server/aggregator/http";
import { geoGuard } from "@/lib/server/geo";

/**
 * POST /api/markets/AAPL/buy
 *   { sender, usdgAmount: "250", recipient?: "vault" | "wallet", token?, slippageBps?, attested?: true, router?: "kyberswap" | "paraswap" }
 *   -> BuyTx { steps: [approve exact USDG to the router, swap], quote, router, minOut, expiresAt, simulation, chainId, ...,
 *              jurisdiction: { attested, attestationRequired? } }
 *
 * Returns UNSIGNED steps only. Nothing is signed, sent or held here.
 * - Input is USDG only; the token must be on the pinned buy allowlist (robinhood-tokens.json: tier
 *   sip or borrow, or buy-once with a verified Chainlink feed), and the buy is refused without a
 *   Chainlink reference price or a passing simulation.
 * - Rate limited per client address, and per client address + sender together (never per sender
 *   alone, so nobody can lock another wallet out).
 * - The output goes to the sender's own SaveEZ vault (VaultFactory.vaultOf, refused if there is none)
 *   or, when asked, to the sender's wallet. No other recipient, router, `to` or calldata is accepted.
 * - `router` asks for the route the person picked: KyberSwap or Velora only (any other value is refused
 *   with 400). Every check below still runs, and a chosen router that cannot build is refused
 *   (`route-unavailable`) instead of switching to the other one. Without it, the best of the two.
 * - Only when the app runs on Robinhood Chain with USDG and NEXT_PUBLIC_MARKETS_BUY=1.
 * - Refused with 451 when the visitor's country may not be offered Robinhood stock tokens
 *   (lib/server/geo.ts geoGuard): US persons, Canada, the UK, Switzerland and Robinhood's prohibited list,
 *   and in production an unknown country (also Tor, pseudo codes) unless GEO_ALLOW_UNKNOWN=1. Refused with
 *   503 (code geo_not_configured) in production off Vercel without GEO_COUNTRY_HEADER and
 *   TRUSTED_IP_HEADER (lib/server/edge-config.ts), instead of sharing one rate-limit bucket.
 * - `attested: true` says the person gave the /start self-attestation for this wallet (the SaveEZ app
 *   sends it after hasAttested()). Without it the steps are still built, and the answer carries
 *   `jurisdiction.attestationRequired` so any other client knows to ask first (audit D-W-01).
 */

/** The strict body schema (lib/server/aggregator/buy-body.ts, tested there). */
const Body = BuyBody;

const ATTESTATION_REQUIRED =
  "Not confirmed: this request did not say the person confirmed they are not a US person and not in a restricted country. Ask them to confirm (the SaveEZ start page) before they sign.";

export async function POST(request: Request, { params }: { params: Promise<{ ticker: string }> }) {
  // Jurisdiction guard first: a blocked country never gets buy steps (read-only market pages stay open).
  const blocked = geoGuard(request);
  if (blocked) return blocked;
  if (!appCanBuild()) return json({ error: `Buying here needs SaveEZ on ${ROBINHOOD.name} with USDG.`, code: "wrong-network" }, 409);
  if (!buyEnabled()) return json({ error: "Buying at best price is not switched on yet. Compare prices here and buy from Invest.", code: "buy-disabled" }, 409);

  const text = await request.text().catch(() => "");
  if (text.length > 2000) return json({ error: "Request too large.", code: "too-large" }, 413);
  let raw: unknown = null;
  try {
    raw = JSON.parse(text);
  } catch {
    // handled below
  }
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0]?.message ?? "That request could not be read.", code: "bad-request" }, 400);
  }
  const body = parsed.data;
  const sender = body.sender as Address;

  const limited = await marketLimit(request, BUY_RULES, { key: sender, shared: true });
  if (limited) return limited;

  const { ticker } = await params;

  // Cheap refusal before any venue quote, build or simulation (audit D-W-12): only assets SaveEZ
  // tracks go into a vault. The same check runs again on the built token below.
  if (body.recipient === "vault") {
    const t = normaliseTicker(ticker.slice(0, 16));
    const pinned = body.token ? pinnedByAddress(body.token) : t ? pinnedBySymbol(t) : undefined;
    if (pinned && !ASSETS.some((a) => a.token.toLowerCase() === pinned.address.toLowerCase())) {
      return json({ error: `${pinned.symbol} is not a SaveEZ asset yet, so it cannot go into your vault. Choose your wallet instead.`, code: "not-a-vault-asset" }, 409);
    }
  }

  let recipient: Address = sender;
  if (body.recipient === "vault") {
    let vault: Address;
    try {
      const client = createPublicClient({ chain: CHAIN, transport: http(RPC_URL, { timeout: 8000 }) });
      vault = (await client.readContract({ address: ADDR.factory, abi: factoryAbi, functionName: "vaultOf", args: [sender] })) as Address;
    } catch (e) {
      return errorReply(e, "vault lookup");
    }
    if (!vault || vault.toLowerCase() === zeroAddress) {
      return json({ error: "You do not have a SaveEZ vault yet. Open one first, or choose to receive in your wallet.", code: "no-vault" }, 409);
    }
    recipient = vault;
  }

  try {
    const tx = await buildBestBuyTx({
      ticker: ticker.slice(0, 16),
      token: body.token as Address | undefined,
      usdgAmount: body.usdgAmount,
      sender,
      recipient,
      slippageBps: body.slippageBps,
      router: body.router,
    });
    // Only assets SaveEZ tracks go into a vault, so every holding shows in the portfolio and can be managed.
    if (body.recipient === "vault" && !ASSETS.some((a) => a.token.toLowerCase() === tx.token.address.toLowerCase())) {
      return json({ error: `${tx.token.symbol} is not a SaveEZ asset yet, so it cannot go into your vault. Choose your wallet instead.`, code: "not-a-vault-asset" }, 409);
    }
    const attested = body.attested === true;
    return json({ ...tx, jurisdiction: { attested, ...(attested ? {} : { attestationRequired: ATTESTATION_REQUIRED }) } });
  } catch (e) {
    return errorReply(e, "market buy");
  }
}
