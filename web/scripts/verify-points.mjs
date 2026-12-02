// Recomputes one weekly points epoch from the chain and compares it with what the site stored.
// Read only: it only reads logs and block times from an RPC and (with --api) public points data.
// No keys, no database, nothing is written.
//
//   node scripts/verify-points.mjs --epoch 3 --api https://your-site
//   node scripts/verify-points.mjs --epoch 3 --network robinhood-testnet --file export.json --rpc https://rpc.testnet.chain.robinhood.com
//
// --api reads /api/points/epoch (block range, hashes and every row) from the site. --file reads the same
// JSON from a saved export. Without --network the build default applies (NEXT_PUBLIC_NETWORK, else testnet).
// Exit code 0 when every hash matches, 1 when something differs, 2 for a usage or read error.
// The streak bonus uses the earlier weeks' stored rows (each is verified at its own epoch); an agent's
// track label is server data and is not part of the hashes. The cluster flags (flags hash) are recomputed from the
// same chain data; a reviewer's decisions are not part of it. Needs Node 24 or newer (it runs the .ts files).
import { readFileSync } from "node:fs";

const here = (p) => new URL(p, import.meta.url).href;

const { parseArgs, compareEpoch, diffRows, streakPriorFromEpochs } = await import(here("../lib/points/verify.ts"));
const parsed = parseArgs(process.argv.slice(2));
if (!parsed.ok) {
  console.error(parsed.error);
  process.exit(2);
}
const args = parsed.args;
// The network must be set before the app's network modules are loaded (they read it once).
if (args.network) process.env.NEXT_PUBLIC_NETWORK = args.network;
if (args.rpc) process.env.POINTS_RPC_URL = args.rpc;

async function loadStored(epochNumber, optional = false) {
  if (args.file) {
    if (epochNumber !== args.epoch) return null; // a single export carries only the epoch under test
    return JSON.parse(readFileSync(args.file, "utf8"));
  }
  const rows = [];
  let epoch = null;
  for (let offset = 0; ; offset += 1000) {
    const res = await fetch(`${args.api}/api/points/epoch?epoch=${epochNumber}&offset=${offset}&limit=1000`);
    if (res.status === 404 && optional) return null;
    if (!res.ok) throw new Error(`The site answered ${res.status} for epoch ${epochNumber}.`);
    const body = await res.json();
    epoch = body.epoch;
    rows.push(...body.rows);
    if (body.rows.length < 1000) break;
  }
  return { epoch, rows };
}

try {
  const [{ CHAIN_ID, NETWORK }, { epochZero }, { pointsContracts }, { createRpcChain, pointsRpcUrl }, { computeEpoch }, { RULES_VERSION }, { emptyRegistry }] = await Promise.all([
    import(here("../lib/network.ts")),
    import(here("../lib/points/epoch.ts")),
    import(here("../lib/server/points/addresses.ts")),
    import(here("../lib/server/points/chain.ts")),
    import(here("../lib/server/points/compute.ts")),
    import(here("../lib/points/rules.ts")),
    import(here("../lib/points/events.ts")),
  ]);
  const stored = await loadStored(args.epoch);
  if (!stored.epoch) throw new Error("The stored epoch has no record.");
  const contracts = pointsContracts();
  const chain = contracts ? createRpcChain({ rpcUrl: pointsRpcUrl() }) : null;
  const zero = epochZero(NETWORK, process.env);
  if (!contracts || !chain || zero === null) throw new Error(`SaveEZ is not deployed on ${NETWORK}, or points do not run there yet.`);
  console.log(`Verifying epoch ${args.epoch} on ${NETWORK} (chain ${CHAIN_ID}), ${stored.rows.length} stored rows, status ${stored.epoch.status}.`);

  // The streak input comes from the stored rows of the earlier epochs, never from the rows under test.
  const previous = [];
  for (let k = 1; k <= 4 && args.epoch - k >= 0; k++) previous.push((await loadStored(args.epoch - k, true))?.rows ?? []);
  if (stored.epoch.rulesVersion !== RULES_VERSION) {
    console.log(`This epoch was scored with rules version ${stored.epoch.rulesVersion}; this code is version ${RULES_VERSION}. Old rule sets are not kept, so it cannot be verified here.`);
    process.exit(2);
  }
  const head = await chain.head();
  const comp = await computeEpoch({ chain, zero, epoch: args.epoch, head, excluded: contracts.excluded, registry: emptyRegistry(), streakPrior: streakPriorFromEpochs(previous), prepares: [] });
  const result = compareEpoch(
    { rulesVersion: stored.epoch.rulesVersion, fromBlock: stored.epoch.fromBlock, toBlock: stored.epoch.toBlock, eventsHash: stored.epoch.eventsHash, scoresHash: stored.epoch.scoresHash, inputsHash: stored.epoch.inputsHash, flagsHash: stored.epoch.flagsHash },
    { rulesVersion: RULES_VERSION, fromBlock: comp.window.fromBlock, toBlock: comp.window.toBlock, eventsHash: comp.eventsHash, scoresHash: comp.scoresHash, inputsHash: comp.inputsHash, flagsHash: comp.flagsHash },
  );
  for (const c of result.checks) console.log(`${c.ok ? "ok  " : "DIFF"} ${c.name}: stored ${c.stored} | recomputed ${c.recomputed}`);
  if (!result.ok) {
    const d = diffRows(stored.rows, comp.rows);
    console.log(`Rows: ${d.missing.length} only stored, ${d.extra.length} only recomputed, ${d.different.length} scored differently.`);
    for (const x of d.different.slice(0, 20)) console.log(`  ${x.wallet}: stored ${x.stored}, recomputed ${x.recomputed}${x.sameBreakdown ? "" : " (breakdown differs)"}`);
    if (stored.epoch.status !== "final") console.log("Note: this epoch is not final; a provisional epoch can differ.");
    process.exit(1);
  }
  console.log("Every check matches.");
} catch (e) {
  console.error(`Could not verify: ${e instanceof Error ? e.message : e}`);
  process.exit(2);
}
