import { agentClientIp, type ClientIpEnv } from "../agent/limit.ts";
import { isBot } from "./classify.ts";
import { trackEventSchema } from "./events.ts";
import { analyticsSalt, limiterId, prefersPrivacy, type SaltEnv } from "./hash.ts";
import { fixedWindow } from "./limit.ts";
import { recordTrackEvent } from "./record.ts";
import { analyticsNamespace, analyticsStore, type AnalyticsStore, type StoreEnv } from "./store.ts";
import { strictSameOrigin } from "./login.ts";

/**
 * POST /api/track: the browser beacon (components/analytics-beacon.tsx) for what the server cannot
 * see: client-side page views, a wallet connecting, a transaction prepared or confirmed.
 * Same-origin only, JSON only, small bodies, validated with zod, 60 a minute per address.
 * Crawlers are ignored. Answers 204 with no body; nothing is ever echoed back.
 */

export const TRACK_LIMIT = { limit: 60, windowSeconds: 60 } as const;
const MAX_BODY = 1024;

export type TrackDeps = { env?: StoreEnv & SaltEnv & ClientIpEnv; store?: AnalyticsStore; now?: () => number };

const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

export async function handleTrack(request: Request, deps: TrackDeps = {}): Promise<Response> {
  const env = deps.env ?? (process.env as StoreEnv & SaltEnv & ClientIpEnv);
  if (!strictSameOrigin(request)) return answer(403);
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) return answer(415);
  const ua = request.headers.get("user-agent") ?? "";
  if (isBot(ua)) return answer(204);

  const store = deps.store ?? analyticsStore(env);
  const now = (deps.now ?? Date.now)();
  const ip = agentClientIp(request.headers, env);
  try {
    const rl = await fixedWindow(store, `${analyticsNamespace(env)}track:${limiterId(analyticsSalt(env) ?? "track", ip)}`, TRACK_LIMIT.limit, TRACK_LIMIT.windowSeconds, now);
    if (rl.limited) return answer(429);
  } catch {
    return answer(429);
  }

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return answer(413);
    body = JSON.parse(text);
  } catch {
    return answer(400);
  }
  const parsed = trackEventSchema.safeParse(body);
  if (!parsed.success) return answer(400);

  try {
    await recordTrackEvent(parsed.data, { now: new Date(now), salt: analyticsSalt(env), ip, ua, privacy: prefersPrivacy(request.headers), env }, store);
  } catch {
    // analytics must never bother the visitor
  }
  return answer(204);
}
