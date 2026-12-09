import { isAddress } from "viem";
import { z } from "zod";
import { BUILDABLE_ROUTERS } from "./types.ts";

/**
 * The request body of POST /api/markets/[ticker]/buy (app/api/markets/[ticker]/buy/route.ts), kept here
 * so the tests check the exact schema the route uses. Strict: unknown keys are refused, so no client
 * can pass a recipient address, a router address, a `to` or calldata.
 */

const ADDRESS = z.string().refine((s) => isAddress(s, { strict: false }), "Not an address");

export const BuyBody = z.strictObject({
  sender: ADDRESS,
  usdgAmount: z.string().max(20).regex(/^\d{1,9}(\.\d{1,6})?$/, "Enter a USDG amount like 100 or 25.50."),
  recipient: z.enum(["vault", "wallet"]).default("vault"),
  token: ADDRESS.optional(),
  slippageBps: z.number().int().min(0).max(100).optional(),
  attested: z.literal(true).optional(),
  // The route the person picked. Only routers SaveEZ builds and checks; every other venue is compare only.
  router: z.enum(BUILDABLE_ROUTERS, { error: "SaveEZ only builds buys through KyberSwap or Velora. Pick one of those routes." }).optional(),
});

export type BuyBodyInput = z.infer<typeof BuyBody>;
