// Read-only check of Fairblock Stabletrust (private pay) on Robinhood Chain mainnet. Sends nothing,
// needs no key and reads no .env file. Run from web/:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/fairblock-check.mjs
// It reads the address pinned in lib/fairblock-config.ts and prints: code present, owner (and whether it
// is a single key), paused, Predicate screening, Fairblock's fees, the USDG it holds, and whether the
// proxy and facet code match Fairblock's Arbitrum One contract (the evidence in
// docs/FAIRBLOCK-PRIVATE-PAYROLL.md). Exit code 1 if the contract has no code or is paused.
import { ethers } from "ethers";
import { ConfidentialTransferClient } from "@fairblock/stabletrust";
import { FAIRBLOCK_BY_CHAIN } from "../lib/fairblock-config.ts";
import { NETWORKS } from "../lib/network-config.ts";

const CHAIN_ID = NETWORKS.robinhood.chainId;
const RPC = NETWORKS.robinhood.rpcUrl;
const ARBITRUM_RPC = "https://arb1.arbitrum.io/rpc";
const ARBITRUM_DIAMOND = "0xCAA6384D5Ac8b9111D482dd676BB890f2b6e9513";
const fb = FAIRBLOCK_BY_CHAIN[CHAIN_ID];
if (!fb) throw new Error(`No Fairblock deployment pinned for chain ${CHAIN_ID}`);

const ABI = [
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
  "function predicateEnabled() view returns (bool)",
  "function facetAddresses() view returns (address[])",
  "function feeToken() view returns (address)",
  "function nonAnonymousTransferFee() view returns (uint256)",
  "function nonAnonymousWithdrawFee() view returns (uint256)",
  "function nonAnonymousWithdrawFeePpm() view returns (uint256)",
];
const ERC20 = ["function symbol() view returns (string)", "function decimals() view returns (uint8)", "function balanceOf(address) view returns (uint256)"];

const provider = new ethers.JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
const net = await provider.getNetwork();
if (Number(net.chainId) !== CHAIN_ID) throw new Error(`RPC answered chain ${net.chainId}, expected ${CHAIN_ID}`);

const c = new ethers.Contract(fb.contract, ABI, provider);
const maybe = async (f) => {
  try {
    return await f();
  } catch (e) {
    return `unreadable (${e.shortMessage ?? e.message})`;
  }
};
const code = await provider.getCode(fb.contract);
const owner = await maybe(() => c.owner());
const ownerCode = typeof owner === "string" && ethers.isAddress(owner) ? await provider.getCode(owner) : "0x";
const feeToken = await maybe(() => c.feeToken());
const token = new ethers.Contract(fb.token, ERC20, provider);
const [symbol, decimals, held] = await Promise.all([token.symbol(), token.decimals(), token.balanceOf(fb.contract)]);
const block = await provider.getBlockNumber();

// Same code as Fairblock's Arbitrum One contract? (proxy and the set of facet code hashes)
async function codeHashes(p, addr) {
  const d = new ethers.Contract(addr, ABI, p);
  const proxy = ethers.keccak256(await p.getCode(addr));
  const facets = await d.facetAddresses();
  const hashes = await Promise.all(facets.map(async (f) => ethers.keccak256(await p.getCode(f))));
  return { proxy, facets: facets.length, set: new Set(hashes) };
}
let sameAsArbitrum = "not checked";
try {
  const rh = await codeHashes(provider, fb.contract);
  const arb = await codeHashes(new ethers.JsonRpcProvider(ARBITRUM_RPC, 42161, { staticNetwork: true }), ARBITRUM_DIAMOND);
  const facetsMatch = rh.set.size === arb.set.size && [...rh.set].every((h) => arb.set.has(h));
  sameAsArbitrum = `proxy ${rh.proxy === arb.proxy ? "same" : "DIFFERENT"}, facets ${rh.facets} here / ${arb.facets} on Arbitrum, code ${facetsMatch ? "all same" : "DIFFERENT"}`;
} catch (e) {
  sameAsArbitrum = `could not compare (${e.shortMessage ?? e.message})`;
}

// The SDK accepts the pinned address for this chain (it checks its ABI; no WebAssembly is loaded here),
// and the same read calls the app makes (lib/confidential.ts) work through it.
let sdk = "ok";
let sdkReads = {};
try {
  const client = new ConfidentialTransferClient(RPC, fb.contract, CHAIN_ID, { applicationName: "SaveEZ" });
  if (client.config.contractAddress.toLowerCase() !== fb.contract.toLowerCase()) sdk = "WRONG ADDRESS";
  const sample = "0x000000000000000000000000000000000000dEaD";
  const info = await client.getAccountInfo(sample);
  const [feeTok, tFee, wFee, wPpm] = await Promise.all([client.getFeeToken(), client.getNonAnonymousTransferFee(), client.getNonAnonymousWithdrawFee(), client.getNonAnonymousWithdrawFeePpm()]);
  const [c1] = await client.contract.getPending(sample, fb.token);
  const quote = await client.getWithdrawalFeeQuote(fb.token, 1_000_000n);
  const selector = client.contract.interface.getFunction("transferConfidential(address,address,bytes,bool,(string,uint256,address,bytes))")?.selector;
  sdkReads = {
    getAccountInfo: `ok (sample address exists: ${info.exists})`,
    fees: `token ${feeTok}, transfer ${tFee}, withdraw ${wFee} + ${wPpm} ppm`,
    getPending: `ok (${c1 === "0x" ? "empty" : "has data"})`,
    withdrawQuoteFor1USDG: `net ${quote.estimatedNetAmount} of ${quote.grossAmount} (fixed fee ${quote.fixedFee} wei)`,
    transferSelector: selector ?? "NOT FOUND",
  };
} catch (e) {
  sdk = `refused (${e.message})`;
}

const paused = await maybe(() => c.paused());
const out = {
  chain: `Robinhood Chain mainnet (${CHAIN_ID}), block ${block}`,
  contract: fb.contract,
  hasCode: code !== "0x",
  codeBytes: (code.length - 2) / 2,
  owner,
  ownerKind: ownerCode === "0x" ? "single key (EOA), no multisig" : "contract (for example a multisig)",
  ownerSameAsPinned: typeof owner === "string" && owner.toLowerCase() === fb.ownerAtCheck.toLowerCase(),
  paused,
  predicateEnabled: await maybe(() => c.predicateEnabled()),
  feeToken: feeToken === ethers.ZeroAddress ? "ETH (native)" : feeToken,
  transferFee: String(await maybe(() => c.nonAnonymousTransferFee())),
  withdrawFixedFee: String(await maybe(() => c.nonAnonymousWithdrawFee())),
  withdrawFeePpm: String(await maybe(() => c.nonAnonymousWithdrawFeePpm())),
  token: `${symbol} ${fb.token} (${decimals} decimals)`,
  tokenHeldByContract: `${ethers.formatUnits(held, decimals)} ${symbol}`,
  sameCodeAsArbitrumOne: sameAsArbitrum,
  sdkAcceptsAddress: sdk,
  sdkReads,
};
console.log(out);
if (!out.hasCode || paused !== false) process.exitCode = 1;
