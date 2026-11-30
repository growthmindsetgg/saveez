import { createPublicClient, http } from "viem";
import {
  clearCookie,
  configured,
  dbNonceStore,
  ensureProfile,
  json,
  notConfigured,
  revokeSessions,
  sessionClaims,
  sessionCookie,
  sessionVersion,
  sessionWallet,
  signInDomains,
} from "@/lib/server/backend";
import { needsRenewal } from "@/lib/server/session-token";
import { checkSignIn } from "@/lib/server/signin-check";
import { CHAIN, CHAIN_ID, RPC_URL } from "@/lib/network";

// Smart contract wallets are checked on the network the site runs on (Robinhood Chain, lib/network.ts).
const chain = createPublicClient({ chain: CHAIN, transport: http(RPC_URL) });

/**
 * Who is signed in, and whether the account database is connected at all. A valid session with less
 * than 12 hours left is renewed here (sliding 24-hour sessions, audit W-08), so a person who keeps
 * using the app is not asked to sign again, while a copied cookie that is not refreshed dies in a day.
 */
export async function GET(request: Request) {
  if (!configured()) return json({ configured: false, address: null });
  const address = await sessionWallet(request);
  const claims = address ? sessionClaims(request) : null;
  if (address && claims && needsRenewal(claims, Date.now())) {
    return json({ configured: true, address }, 200, { "Set-Cookie": sessionCookie(address, claims.version) });
  }
  return json({ configured: true, address });
}

/**
 * Step 2 of sign-in: the wallet signed a "Sign-In with Ethereum" message holding our domain,
 * the chain and a nonce from POST /api/session/nonce. We check all three, use up the nonce,
 * check the signature and set a session cookie.
 */
export async function POST(request: Request) {
  if (!configured()) return notConfigured();
  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

  const result = await checkSignIn({
    message: body.message,
    signature: body.signature,
    domains: signInDomains(request),
    chainId: CHAIN_ID,
    now: new Date(),
    store: dbNonceStore,
    // Works for normal wallets and for smart contract wallets.
    verify: (p) => chain.verifyMessage(p),
  });
  if (!result.ok) return json({ error: result.error }, result.status);

  // First sign-in creates the wallet's profile and its unique ID.
  const profile = await ensureProfile(result.address).catch(() => null);
  if (!profile) return json({ error: "Could not set up your profile. Try again." }, 500);
  const version = await sessionVersion(result.address).catch(() => null);
  if (version === null) return json({ error: "Could not start your session. Try again." }, 500);

  return json({ configured: true, address: result.address, uid: profile.uid }, 200, {
    "Set-Cookie": sessionCookie(result.address, version),
  });
}

/**
 * Sign out. Ends the session on the server too (the wallet's session version goes up), so a copy of
 * the cookie on another computer stops working as well: signing out signs this wallet out everywhere.
 */
export async function DELETE(request: Request) {
  if (configured()) {
    const wallet = await sessionWallet(request);
    if (wallet) await revokeSessions(wallet).catch((e) => console.error("sign out:", e instanceof Error ? e.message : "error"));
  }
  return json({ address: null }, 200, { "Set-Cookie": clearCookie() });
}
