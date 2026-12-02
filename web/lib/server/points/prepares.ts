import { createHash } from "node:crypto";
import { configured, db } from "../backend.ts";
import { CHAIN_ID } from "../../network.ts";

/**
 * The agent prepare log (docs/POINTS-PROGRAM.md 2.4). When the agent API prepares a transaction for a wallet,
 * one row per step is written to agent_prepares (wallet, surface, tool, to, calldata hash, time). The points
 * job uses it only to label a wallet's week "agent" or "person"; it never changes a score, and it is the
 * caller's statement, not proof.
 *
 * logAgentPrepare is fire and forget: it never throws, never blocks and never fails the request. It needs the
 * account database and does nothing without it. It stores no calldata, only its hash.
 *
 * Call sites (one line each, after runTool returns): the `run()` function of app/api/agent/[tool]/route.ts
 * (surface "rest"), lib/server/agent/mcp.ts after runTool (surface "mcp") and lib/server/agent/a2a.ts after
 * runTool (surface "a2a"):
 *   logAgentPrepare(result, { surface: "rest", tool });
 */

export type PrepareSurface = "mcp" | "rest" | "a2a" | "chat";

export type PrepareRow = { chain_id: number; wallet: string; surface: PrepareSurface; tool: string; to_address: string; calldata_hash: string };

const isAddr = (v: unknown): v is string => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);

/** The rows to store for a tool result: nothing unless it is a successful prepare with transactions. Pure. */
export function prepareRows(result: unknown, meta: { surface: PrepareSurface; tool: string; chainId?: number }): PrepareRow[] {
  const r = result as { ok?: unknown; transactions?: unknown } | null;
  if (!r || r.ok !== true || !Array.isArray(r.transactions) || !meta.tool.startsWith("prepare_")) return [];
  const rows: PrepareRow[] = [];
  for (const t of r.transactions as { from?: unknown; to?: unknown; data?: unknown }[]) {
    if (!isAddr(t?.from) || !isAddr(t?.to) || typeof t.data !== "string") continue;
    rows.push({
      chain_id: meta.chainId ?? CHAIN_ID,
      wallet: t.from.toLowerCase(),
      surface: meta.surface,
      tool: meta.tool.slice(0, 60),
      to_address: t.to.toLowerCase(),
      calldata_hash: createHash("sha256").update(t.data).digest("hex"),
    });
  }
  return rows;
}

async function schedule(task: () => Promise<void>) {
  try {
    const { after } = await import("next/server");
    after(task);
  } catch {
    // Outside a request (a script or a test): just run it.
    void task().catch(() => {});
  }
}

/** Records a prepare for the points track label. Safe to call without awaiting; never throws. */
export function logAgentPrepare(result: unknown, meta: { surface: PrepareSurface; tool: string }): void {
  try {
    const rows = prepareRows(result, meta);
    if (rows.length === 0 || !configured()) return;
    void schedule(async () => {
      try {
        const { error } = await db().from("agent_prepares").insert(rows);
        if (error) console.warn("agent prepare not logged:", error.message);
      } catch {
        // Logging never matters more than the request.
      }
    }).catch(() => {});
  } catch {
    // Same: swallowed.
  }
}
