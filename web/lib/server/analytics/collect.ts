import { agentClientIp, type ClientIpEnv } from "../agent/limit.ts";
import { classifyRequest } from "./classify.ts";
import { analyticsSalt, prefersPrivacy, type SaltEnv } from "./hash.ts";
import { recordHit } from "./record.ts";
import type { StoreEnv } from "./store.ts";

/**
 * Called by proxy.ts for every matched request. Classifies synchronously (path and headers only),
 * then hands the write to `waitUntil` so the response never waits for it. One pipeline POST with a
 * short timeout; every error is swallowed. Never reads the body.
 */
export function collect(
  request: { method: string; nextUrl: { pathname: string }; headers: Headers },
  waitUntil: (p: Promise<unknown>) => void,
  env: StoreEnv & SaltEnv & ClientIpEnv = process.env as StoreEnv & SaltEnv & ClientIpEnv,
): void {
  try {
    const hit = classifyRequest({ method: request.method, pathname: request.nextUrl.pathname, headers: request.headers });
    if (hit.type === "skip") return;
    const ctx = {
      now: new Date(),
      salt: analyticsSalt(env),
      ip: agentClientIp(request.headers, env),
      ua: request.headers.get("user-agent") ?? "",
      privacy: prefersPrivacy(request.headers),
      env,
    };
    waitUntil(recordHit(hit, ctx).catch(() => undefined));
  } catch {
    // Analytics must never break a request.
  }
}
