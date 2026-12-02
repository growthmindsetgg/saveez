"use client";

import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";
import { useAccount } from "wagmi";
import type { Action, TrackEvent } from "@/lib/server/analytics/events";

/**
 * Tiny analytics beacon (docs/ADMIN.md). Reports to POST /api/track only what the server cannot see:
 * - client-side page views (the first page load is already counted by proxy.ts);
 * - a wallet connecting (once per address per browser tab session; the server stores only a keyed hash);
 * - transactions prepared and confirmed, through `trackEvent` (see below).
 * Fire-and-forget: it never waits, never retries, never shows an error, and sends nothing from /admin.
 *
 * Mount <AnalyticsBeacon /> once inside the wagmi provider (components/providers.tsx). It renders
 * nothing and wraps itself in Suspense, so it never blocks prerendering.
 */

/** Sends one event. Safe to call anywhere in the browser; does nothing on the server. */
export function trackEvent(event: TrackEvent): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/")) return;
  try {
    void fetch("/api/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => undefined);
  } catch {
    // never bother the visitor
  }
}

/** The kind of action a list of contract calls performs, from the function names (approvals ignored). */
const ACTION_BY_FUNCTION: Record<string, Action> = {
  setPlan: "plan",
  setSipPlanMany: "plan",
  invest: "buy",
  swap: "buy",
  swapExactAmountIn: "buy",
  executePlan: "buy",
  sell: "sell",
  fillOrder: "sell",
  placeOrder: "limit_order",
  deposit: "deposit",
  earn: "earn",
  withdraw: "withdraw",
  withdrawUnallocated: "withdraw",
  stopEarning: "withdraw",
  borrow: "borrow",
  repay: "repay",
  createRun: "payroll",
  runSchedule: "payroll",
  setScheduleActive: "payroll",
};

export function actionOfCalls(calls: readonly { functionName: string }[]): Action {
  for (const c of calls) {
    if (c.functionName === "approve") continue;
    if (ACTION_BY_FUNCTION[c.functionName]) return ACTION_BY_FUNCTION[c.functionName];
    if (/gift/i.test(c.functionName)) return "gift";
  }
  return "other";
}

function Beacon() {
  const pathname = usePathname();
  const { address } = useAccount();
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname) return;
    if (lastPath.current === null) {
      lastPath.current = pathname; // the document load was counted by the server
      return;
    }
    if (pathname === lastPath.current) return;
    lastPath.current = pathname;
    trackEvent({ event: "pageview", path: pathname.slice(0, 200) });
  }, [pathname]);

  useEffect(() => {
    if (!address) return;
    const key = `saveez:beacon:wallet:${address.toLowerCase()}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      // storage blocked: the server de-duplicates anyway
    }
    trackEvent({ event: "wallet_connected", wallet: address });
  }, [address]);

  return null;
}

export function AnalyticsBeacon() {
  return (
    <Suspense fallback={null}>
      <Beacon />
    </Suspense>
  );
}
