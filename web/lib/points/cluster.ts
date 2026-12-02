import type { ChainEvent } from "./events.ts";
import { byPosition } from "./events.ts";
import { sha256 } from "./hash.ts";
import { CLUSTER, CLUSTER_RULES_VERSION, MIN_USDG, type Category } from "./rules.ts";
import type { ScoreRow } from "./score.ts";

/**
 * Cluster detection (docs/POINTS-PROGRAM.md 2.3, rule 7): a deterministic, explainable check for groups of
 * wallets that look like one person, computed from data the weekly job already has. It NEVER bans and never
 * changes a score: it only returns a flag with a machine-readable reason for a human to review.
 *
 * What it can see (honest limits): SaveEZ logs show who sent a gift to whom (opened gift boxes) and who a
 * business paid (payroll runs). They do NOT show where a wallet got its money from outside SaveEZ (a plain USDG
 * or ETH transfer is not a SaveEZ event), so "funded by the same wallet" is only visible through gifts and
 * payroll. Reading token transfers would need new log reads and is an open item.
 *
 * Pure: no network, no clock, no randomness. Everything is sorted, so the same input gives the same flags
 * (and the same flags_hash) however the events were ordered. Relative imports only.
 *
 * Rules (thresholds in rules.ts, CLUSTER):
 * - value_ring: a loop of gifts or payroll pay between at least 3 wallets (A pays B, B pays C, C pays A). A swap
 *   between 2 wallets (a family, two co-founders) is never a ring. A business paying many people is a star, not a ring.
 * - gift_fan_out: one sender whose gifts were opened by 10 or more wallets that do nothing else on SaveEZ.
 * - gift_closed_group: 6 or more connected wallets whose only activity is sending and opening gifts.
 * - fingerprint_linked: 3 or more wallets with the same non-keeper actions (same kind, asset, exact amount and
 *   5 minute window), at least 3 of them connected by gifts or payroll pay.
 * - fingerprint_bulk: 8 or more wallets with one identical fingerprint and no link at all.
 *   Buys the keeper runs on a schedule are NOT part of a fingerprint: the keeper runs many people's plans in one
 *   batch, so identical timing there says nothing. Neither are limit fills the keeper makes.
 * An identical fingerprint alone, a business paying many employees, or two wallets gifting each other never flags.
 */

export type ClusterRule = "value_ring" | "gift_fan_out" | "gift_closed_group" | "fingerprint_linked" | "fingerprint_bulk";

export type ClusterHit = { rule: ClusterRule; /** First 12 hex characters of the sha256 of the sorted member list: the same group has the same id. */ group: string; size: number };

/** The machine-readable reason stored in points_scores.flag_reason. */
export type ClusterReason = { v: number; hits: ClusterHit[] };

export type ClusterFlag = { wallet: string; reason: ClusterReason };

export type ClusterInput = {
  /** Every event the epoch read (events outside the block window are ignored). */
  events: readonly ChainEvent[];
  window: { fromBlock: number; toBlock: number };
  /** The scored rows of the epoch: only wallets with a row can be flagged. */
  rows: readonly Pick<ScoreRow, "wallet" | "breakdown">[];
  /** SaveEZ contracts, the keeper and the fee recipient: never a node of the graph. */
  excluded: ReadonlySet<string>;
  runEmployer?: ReadonlyMap<string, string>;
  giftInfo?: ReadonlyMap<string, { sender: string; usd: bigint }>;
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const groupId = (members: readonly string[]) => sha256([...members].sort(cmp).join(",")).slice(0, 12);

/** Iterative Tarjan: the strongly connected components of a directed graph (no recursion, so a huge loop cannot overflow the stack). */
function stronglyConnected(adj: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let counter = 0;
  for (const root of [...adj.keys()].sort(cmp)) {
    if (index.has(root)) continue;
    const work: { v: string; i: number }[] = [{ v: root, i: 0 }];
    index.set(root, counter);
    low.set(root, counter);
    counter++;
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const top = work[work.length - 1];
      const next = adj.get(top.v) ?? [];
      if (top.i < next.length) {
        const w = next[top.i++];
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter);
          counter++;
          stack.push(w);
          onStack.add(w);
          work.push({ v: w, i: 0 });
        } else if (onStack.has(w)) {
          low.set(top.v, Math.min(low.get(top.v) as number, index.get(w) as number));
        }
      } else {
        work.pop();
        if (work.length) {
          const parent = work[work.length - 1].v;
          low.set(parent, Math.min(low.get(parent) as number, low.get(top.v) as number));
        }
        if (low.get(top.v) === index.get(top.v)) {
          const comp: string[] = [];
          let w: string;
          do {
            w = stack.pop() as string;
            onStack.delete(w);
            comp.push(w);
          } while (w !== top.v);
          out.push(comp);
        }
      }
    }
  }
  return out;
}

/** Union-find over strings, deterministic (the smaller name is always the root). */
function components(nodes: Iterable<string>, edges: readonly (readonly [string, string])[]): Map<string, string[]> {
  const parent = new Map<string, string>();
  for (const n of nodes) parent.set(n, n);
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    let c = x;
    while (parent.get(c) !== r) {
      const n = parent.get(c) as string;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  for (const [a, b] of edges) {
    if (!parent.has(a) || !parent.has(b)) continue;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const out = new Map<string, string[]>();
  for (const n of [...parent.keys()].sort(cmp)) {
    const r = find(n);
    const list = out.get(r) ?? [];
    list.push(n);
    out.set(r, list);
  }
  return out;
}

const GIFT_ONLY: ReadonlySet<Category> = new Set(["giftSent", "giftOpened"]);
const OPENED_ONLY: ReadonlySet<Category> = new Set(["giftOpened"]);

/** Events a person triggers themselves. Scheduled buys and limit fills are made by the keeper, so their timing proves nothing. */
const personDriven = (e: ChainEvent) => {
  switch (e.kind) {
    case "Invested":
      return !e.recurring;
    case "Sold":
    case "Borrowed":
    case "Repaid":
    case "EarningStarted":
    case "Claimed":
    case "GiftOpened":
    case "RunCreated":
      return true;
    default:
      return false;
  }
};

export function detectClusters(input: ClusterInput): ClusterFlag[] {
  const inWindow = input.events.filter((e) => e.block >= input.window.fromBlock && e.block <= input.window.toBlock).sort(byPosition);
  const cats = new Map<string, Set<Category>>();
  for (const r of input.rows) cats.set(r.wallet, new Set(Object.keys(r.breakdown.categories) as Category[]));
  const hasRow = (w: string) => cats.has(w);
  const onlyIn = (w: string, allowed: ReadonlySet<Category>) => {
    const c = cats.get(w);
    return !!c && c.size > 0 && [...c].every((x) => allowed.has(x));
  };
  const ok = (w: string) => !input.excluded.has(w);

  // The money graph, as far as SaveEZ logs show it: an opened gift (sender to receiver) and a salary a business assigned (employer to employee).
  const gifts = new Map<string, [string, string]>();
  const payroll = new Map<string, [string, string]>();
  for (const e of inWindow) {
    if (e.kind !== "GiftOpened") continue;
    const g = input.giftInfo?.get(e.ref ?? "");
    if (!g || g.usd < MIN_USDG || g.sender === e.person || !ok(g.sender) || !ok(e.person)) continue;
    gifts.set(`${g.sender}>${e.person}`, [g.sender, e.person]);
  }
  const employerOf = new Map(input.runEmployer ?? []);
  for (const e of inWindow) if (e.kind === "RunCreated" && e.ref) employerOf.set(e.ref, e.person);
  for (const e of inWindow) {
    if (e.kind !== "SalaryAssigned" || !e.ref || e.usd < MIN_USDG) continue;
    const employer = employerOf.get(e.ref);
    if (!employer || employer === e.person || !ok(employer) || !ok(e.person)) continue;
    payroll.set(`${employer}>${e.person}`, [employer, e.person]);
  }
  const giftEdges = [...gifts.values()];
  const edges = [...giftEdges, ...payroll.values()];

  const hits = new Map<string, ClusterHit[]>();
  const hit = (members: readonly string[], rule: ClusterRule) => {
    const flagged = members.filter(hasRow);
    if (flagged.length === 0) return;
    const h: ClusterHit = { rule, group: groupId(members), size: members.length };
    for (const w of flagged) {
      const list = hits.get(w) ?? [];
      if (!list.some((x) => x.rule === h.rule && x.group === h.group)) list.push(h);
      hits.set(w, list);
    }
  };

  // value_ring: a loop of 3 or more wallets.
  const adj = new Map<string, string[]>();
  for (const [a, b] of edges) {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    if (!adj.has(b)) adj.set(b, []);
  }
  for (const list of adj.values()) list.sort(cmp);
  for (const comp of stronglyConnected(adj)) if (comp.length >= CLUSTER.ringMin) hit(comp, "value_ring");

  // gift_fan_out: one sender, many receivers that do nothing but open the gift.
  const receivers = new Map<string, string[]>();
  for (const [from, to] of giftEdges) receivers.set(from, [...(receivers.get(from) ?? []), to]);
  for (const [sender, list] of [...receivers].sort((a, b) => cmp(a[0], b[0]))) {
    const distinct = [...new Set(list)].sort(cmp);
    if (distinct.length < CLUSTER.fanOutMin) continue;
    const deadEnd = distinct.filter((w) => onlyIn(w, OPENED_ONLY));
    if (deadEnd.length * 100 >= distinct.length * CLUSTER.fanOutDeadEndPercent) hit([sender, ...deadEnd], "gift_fan_out");
  }

  // gift_closed_group: a connected group that only trades gifts among itself.
  const giftNodes = new Set(giftEdges.flat());
  for (const members of components(giftNodes, giftEdges).values()) {
    if (members.length >= CLUSTER.closedGroupMin && members.every((w) => onlyIn(w, GIFT_ONLY))) hit(members, "gift_closed_group");
  }

  // fingerprints: identical non-keeper actions in the same 5 minute windows.
  const prints = new Map<string, string[]>();
  const perWallet = new Map<string, { tuples: string[]; kinds: Set<string> }>();
  for (const e of inWindow) {
    if (!hasRow(e.person) || !personDriven(e)) continue;
    const p = perWallet.get(e.person) ?? { tuples: [], kinds: new Set<string>() };
    p.tuples.push(`${e.kind}|${e.asset ?? ""}|${e.usd.toString()}|${Math.floor(e.ts / CLUSTER.fingerprintBucketSeconds)}`);
    p.kinds.add(e.kind);
    perWallet.set(e.person, p);
  }
  for (const [wallet, p] of [...perWallet].sort((a, b) => cmp(a[0], b[0]))) {
    if (p.tuples.length < CLUSTER.fingerprintMinActions || p.kinds.size < 2) continue;
    const key = [...p.tuples].sort(cmp).join(";");
    prints.set(key, [...(prints.get(key) ?? []), wallet]);
  }
  const weak = components(new Set(edges.flat()), edges);
  const componentOf = new Map<string, string>();
  for (const [root, members] of weak) for (const m of members) componentOf.set(m, root);
  for (const members of [...prints.values()].sort((a, b) => cmp(a[0], b[0]))) {
    if (members.length < CLUSTER.fingerprintLinkedMin) continue;
    const perComponent = new Map<string, number>();
    for (const m of members) {
      const c = componentOf.get(m);
      if (c !== undefined) perComponent.set(c, (perComponent.get(c) ?? 0) + 1);
    }
    const linked = Math.max(0, ...perComponent.values());
    if (linked >= CLUSTER.fingerprintLinkedMin) hit(members, "fingerprint_linked");
    else if (members.length >= CLUSTER.fingerprintBulkMin) hit(members, "fingerprint_bulk");
  }

  return [...hits]
    .sort((a, b) => cmp(a[0], b[0]))
    .map(([wallet, list]) => ({ wallet, reason: { v: CLUSTER_RULES_VERSION, hits: [...list].sort((a, b) => cmp(a.rule, b.rule) || cmp(a.group, b.group)) } }));
}
