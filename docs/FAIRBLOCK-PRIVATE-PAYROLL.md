# Private payroll with Fairblock: research, design and decision

Status: **updated 2026-12-03. Fairblock is live on Robinhood Chain mainnet (4663) with USDG, and private payroll is now on for mainnet builds** (section 0a). Testnet (46630) still has no Fairblock contract, so testnet builds keep private pay off. Sections 0 to 10 below are the earlier research (1 and 2 December), kept for the design, threat model and conflicts, which still apply.

No contracts were added. Nothing was deployed and no transaction was sent. The 2 December re-check only made read-only calls (`cast code`, `cast call`) and web reads.

---

## 0a. Update of 3 December 2026: Fairblock on Robinhood Chain mainnet

**Answer: Fairblock StableTrust runs on Robinhood Chain mainnet, and SaveEZ mainnet builds now use it for private payroll.** Nothing on Robinhood Chain testnet.

### Evidence (read only, no transaction sent)

| Check | Result (2026-12-03) |
|---|---|
| Fairblock's live app, https://app.stabletrust.io (linked from https://docs.fairblock.network/ct/guides/apps/stabletrust-app), chain config `robinhood_mainnet` | Chain id 4663, RPC `rpc.mainnet.chain.robinhood.com`, explorer `robinhoodchain.blockscout.com`, contract **`0xe76F1D7501ee4617fa2Cdf166680810EDC7bF4E0`**, tokens USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` (6 decimals) and USDe `0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34`. Listed as an active mainnet chain. No Robinhood testnet entry. |
| Docs pages (Stabletrust app, supported networks) | Still do not list Robinhood Chain. The SDK table page is out of date. |
| SDK `@fairblock/stabletrust` | Still 2.0.17. No 4663 entry, so SaveEZ passes the address explicitly (`new ConfidentialTransferClient(rpc, contract, 4663)`, the documented custom-deployment form). The SDK's backend chain key falls back to `"4663"`. |
| On chain (4663) | Code at the address. `facetAddresses()` returns 18 facets, the same diamond layout as Arbitrum One. `paused()` false, `predicateEnabled()` false. It holds 0.02 USDG (someone has used it). |
| Owner | `owner()` is `0x57Fd5E57B360476Be9b6C3f0cC0B6bA2ef2dEB92`, which **has no code: a single wallet, not a multisig.** On Arbitrum One the owner is a 3 of 5 Safe. With no timelock seen, one key can upgrade the contract (`diamondCut`), change fees, pause, or change the operator. |
| Source verification | Not confirmed (the Blockscout API did not answer). |

### What changed in SaveEZ

- `web/lib/fairblock.ts`: Fairblock's contract per chain as a code constant (4663 only). Private pay is on only when the build's chain has an entry and its cash token is the one Fairblock accepts there (USDG).
- `web/lib/confidential.ts`: uses that contract explicitly. `readyToReceive` now answers true, false or unknown; unknown (read failed, or setup still confirming) never counts as "pay normally".
- `web/components/private-payday.tsx`: Pay all waits, with a Check again button, while anyone's private pay status is unknown, so nobody who chose privacy is paid in public by mistake. The private balance and payday show that money is held by Fairblock's contract, not the SaveEZ vault, and that Fairblock can pause it.
- `web/lib/security-headers.ts`: Fairblock's two hosts (`stabletrust-backend-api.fairblock.network`, `api-mainnet.fairblock.network`) and `'wasm-unsafe-eval'` are allowed on mainnet builds only. Testnet builds are unchanged.
- No new contract, no fee (private payroll is free, option A in `docs/REVENUE-MODEL.md`), no keeper path (private pay is "once, now").

### Still to do before telling users

1. **Owner:** make one small real private payday and collect on mainnet (two own wallets), and check on the explorer that only deposit and withdrawal amounts show. Real money: the owner does this, never an assistant.
2. **Ask Fairblock** (section 9 still applies): why the 4663 owner is a single wallet, whether a multisig and timelock are planned, who runs the operator, the fee config, and source verification on Blockscout.
3. Legal review of private salaries (section 8).

---

## 0. Re-check of 2 December 2026

**Answer: confidential payroll with Fairblock is still not available on Robinhood Chain mainnet (4663), and a third party cannot deploy it.** Nothing changed since 1 December. Do not tell users or partners it works on Robinhood Chain.

### What was checked today, and what it showed

| Check | Result (2026-12-02) | Verified? |
|---|---|---|
| Fairblock supported-networks page, https://docs.fairblock.network/ct/sdk-reference/supported-networks | Mainnet: Arbitrum One 42161, Base 8453, Ethereum 1. Testnet: Stable 2201, Arc 5042002, Base Sepolia 84532, Ethereum Sepolia 11155111, Arbitrum Sepolia 421614, Tempo 42431. **No 4663, no 46630.** The page has no date. | Yes (fetched today) |
| SDK chain table, `src/constants.js` on `main` of https://github.com/Fairblock/stabletrust-sdk (`STABLETRUST_CONTRACTS_BY_CHAIN_ID`) | Same 9 chains as the docs. No Robinhood Chain entry. | Yes (fetched today) |
| npm `@fairblock/stabletrust`, https://registry.npmjs.org/@fairblock/stabletrust | Latest is still **2.0.17**, published 2026-10-31. No newer release. SaveEZ pins 2.0.17 (`web/package.json`). | Yes |
| Fairblock GitHub org, most recently pushed repos (https://api.github.com/orgs/Fairblock/repos?sort=pushed) | `stabletrust-sdk` last pushed 2026-10-31, `docs` 2026-10-15, `fairyring` 2026-09-30. Only `Unruggable-AI` moved since (2026-11-27). No sign of new chain work. | Yes. A GitHub code search for "robinhood" in the org could not run (the API needs sign-in), so that row of section 2 is carried over from 1 December. |
| Robinhood Chain mainnet RPC (`rpc.mainnet.chain.robinhood.com`, chain id 4663, block 128,339,745) | No code at **any** of the 9 published Fairblock addresses (3 mainnet, 6 testnet). | Yes (`cast code`). A Robinhood Chain deployment would likely use a new address, so this is a sanity check only; the docs and SDK are the real evidence. |
| Robinhood Chain testnet RPC (`rpc.testnet.chain.robinhood.com`, chain id 46630) | No code at any of the 9 addresses. | Yes |
| Fairblock PEP precompile address `0x94` (used by their Orbit tutorial) | Empty on 4663 and 46630. For comparison, real Arbitrum precompiles (`0x64` ArbSys, `0x71` ArbWasm) show the `0xfe` marker on both chains. So Robinhood Chain's node has **no Fairblock precompile**. | Consistent with "not installed"; strong evidence but not a statement from Robinhood |
| Stylus on Robinhood Chain | `ArbWasm.stylusVersion()` at `0x71` returns 3 on both 4663 and 46630, so Stylus (Rust/WASM contracts) is switched on. (`ArbSys.arbOSVersion()` returns 116; Nitro reports this number with an offset, so the ArbOS version itself is not quoted here.) | Yes (read only) |
| Web search "Fairblock Robinhood Chain" | No announcement, partnership or integration. Only Fairblock marketing that names Robinhood as a kind of institution that needs confidentiality. | Yes, as far as search goes |
| USDG on Fairblock's contracts | A Fairblock-branded docs page on a `vercel.app` domain (not `docs.fairblock.network`; who runs it is unknown), https://fairblock-docusaurus.vercel.app/docs/confidential_transfers/stabletrust, says deposits start with "USDC, USDT, USDG" and CUSD. Not on the official docs domain. On chain, the Ethereum mainnet contract `0xa966...cAcD0` holds **0 USDG** (USDG on Ethereum `0xe343...491D`, read today). For scale, the Arbitrum One contract holds 47.33 USDC. | **Lead only.** Whether USDG is enabled anywhere is not verified. |
| Audits | A press article of 2 October 2026 (https://mpost.io/fairblock-launches-cusd-privacy-stablecoin-on-arbitrum-enabling-confidential-on-chain-payments-for-institutions-and-individuals/) says CUSD "is audited by Nethermind". It gives no report, no scope and no findings. | **Lead only.** Still no published audit report of the Stabletrust diamond found. Ask Fairblock for the Nethermind report and its scope. |

### Can a third party (SaveEZ) deploy it on Robinhood Chain?

- **Confidential transfers (Stabletrust), the only product that hides salaries: no.** Fairblock's own Orbit guide says that for confidential stablecoin transfers developers "do not need to deploy or install any precompiles, modules, or smart contracts; everything is handled automatically by Fairblock's simple smart contracts on each supported chain" (https://github.com/Fairblock/docs/blob/main/pep/guides/build/platform-setup/evm-arbitrum.mdx). In the verified code (section 3) every deposit, transfer and withdrawal is finished by Fairblock's `onlyOperator` relayer, reporting results from FairyRing. A copy deployed by SaveEZ would take deposits and never finish them. Fairblock has to deploy the contract, set the operator, run the relayer for 4663, and add the chain to FairyRing and their backend.
- **PEP (threshold IBE, conditional decryption) via Stylus contracts: technically possible, not useful for payroll, not verified.** Stylus is on, so Fairblock's Arbitrum Stylus IBE contracts could in principle be deployed by anyone, and decryption keys would still have to be relayed from FairyRing (Fairblock's FairyPort relayer or an equivalent). This has not been tried. It also only hides a transaction **until** a condition (a block height or ID); after that the amount is public. That does not keep salaries private.
- **PEP via the `0x94` precompile: no.** It needs a modified Nitro node. Only Robinhood (the chain operator) could do that, and the guide calls it "purely educational".

### What a confidential payroll on Robinhood Chain would need

1. **From Fairblock:** a Stabletrust (ConfidentialMirror) deployment on 46630 and then 4663, with the operator and relayer covering the chain, FairyRing and backend support (`CHAIN_KEY_BY_ID` in the SDK), and USDG enabled with the right scale multiplier. Details and governance questions in section 9.
2. **No bridging of salaries.** Funds stay on Robinhood Chain in Fairblock's contract; only proofs and ciphertexts go to FairyRing through Fairblock's relayer. (Fairblock's guide: "without bridging user's funds".)
3. **From Robinhood:** nothing for Stabletrust. Only the PEP precompile route would need Robinhood to change its node, and SaveEZ does not need that route.
4. **From SaveEZ:** the small steps in section 10 (chain-aware constant, explicit contract address, CSP for WASM, end-to-end test on 46630), the user warnings in section 7, the legal review, and the fee decision in `docs/REVENUE-MODEL.md`.

### What can honestly be done before the mainnet launch

| Option | Honest? | Notes |
|---|---|---|
| Keep private pay **off** in code (`FAIRBLOCK_ON_THIS_CHAIN = false`), launch everything else | Yes | Current state. Nothing to change. |
| Contact Fairblock with the asks in section 9 (testnet 46630 first) | Yes | Owner action. The only path to a real feature. |
| A **"Private pay: coming when our partner supports Robinhood Chain"** notice and an employer waitlist | Yes, if worded as not available | Must not say or imply it works. Collect only an email and company name, with consent. Do not promise a date. |
| Keep the design and the switched-off code current (already built: `web/lib/confidential.ts`, `web/components/private-payday.tsx`, `web/components/private-collect.tsx`) | Yes | Keep the switch a code constant, never an environment variable, so a build cannot turn it on by mistake. |
| Run private pay on **another chain** where Fairblock is live (Arbitrum One, Base, Ethereum) | Possible but not recommended | Real money on a network SaveEZ does not support, a different cash token (USDC; USDG support there is unverified), and moving money to Robinhood Chain afterwards shows the amount anyway. Already rejected in section 5. |
| A SaveEZ-built encryption layer or a mock that "looks private" | **No** | New unaudited cryptography, or plain-number bookkeeping that pretends to be private. Rejected in section 5. |
| Charging a confidential fee | Not before a decision | No SaveEZ contract is in the private pay money path today. Options in `docs/REVENUE-MODEL.md` section 5. |

---

## 1. Short answer for the owner

- **What Fairblock offers today:** "Stabletrust" confidential transfers. You deposit a stablecoin into Fairblock's contract. From then on your balance and the amount of each transfer are encrypted, and only you (and the receiver, for their part) can read them. Wallet addresses stay visible. Withdrawing turns the money back into normal tokens, and the withdrawn amount is visible.
- **Where it runs:** mainnet on Ethereum, Arbitrum One and Base. Testnet on Ethereum Sepolia, Arbitrum Sepolia, Base Sepolia, Stable, Arc and Tempo. **Not on Robinhood Chain.** I checked Fairblock's docs, their SDK's chain table and the npm package (latest 2.0.17, 2026-10-31). As a sanity check I also read the chain: the six Ethereum, Arbitrum and Base addresses and the owner Safe have no code on 4663 or 46630. A new deployment would probably use a different address, so the docs and SDK are the real evidence.
- **Can SaveEZ deploy it ourselves?** No. Fairblock's contract on each chain is a "mirror". Each deposit, transfer and withdrawal only finishes when Fairblock's operator (their relayer, reporting results from their FairyRing network) calls back into the contract. Without Fairblock running that operator for Robinhood Chain, a copy of the contract would accept deposits and never finish anything.
- **Was a Solidity prototype built?** No, on purpose. A payroll contract cannot make the encryption keys or the zero-knowledge proofs, which happen in the user's browser. Against a mock it would be plain-number bookkeeping that pretends to be private. That would be the "fake" build the brief says not to make.
- **What is already built:** private payday for the owner (pay each person privately, a private balance with top-up and withdraw, a payday log) and private collect for team members (collect, invest a share, keep the rest private). It sits in `web/lib/confidential.ts`, `web/components/private-payday.tsx` and `web/components/private-collect.tsx`. It was tried on an earlier test network, never with real money. It is switched off by a code constant, `FAIRBLOCK_ON_THIS_CHAIN = false`.
- **What the owner needs from Fairblock:** a deployment on Robinhood Chain testnet 46630 (with SaveEZ's test USDG enabled), operator and relayer coverage, then mainnet 4663 with USDG enabled. Also answers on governance, fees and audits (section 9). Apply through Fairblock's builders program (https://build.fairblock.network/) or their contact form (https://www.fairblock.network/contact).

---

## 2. Sources checked (all on 2026-12-01)

Everything fetched was treated as untrusted data. Repos were shallow-cloned with git hooks disabled into the session scratchpad folder `fairblock-ref`. No script from them was run. A scan found no install hooks and no `child_process` use in the SDK. The one `new Function` in the SDK is standard wasm-bindgen glue code.

| Source | What it says | Date |
| --- | --- | --- |
| Fairblock GitHub org, https://github.com/Fairblock (67 repos) | Active Stabletrust repos: `stabletrust-sdk`, `stabletrust-api`, `stabletrust-sdk-demo`, `fairblock-confidential-transfer-sandbox`, `wdk-protocol-confidential-fairblock-evm`, `docs`. No Robinhood mention in any of them. | repos pushed 2026-05 to 2026-11 |
| `Fairblock/docs`, `ct/sdk-reference/supported-networks.mdx` (live at https://docs.fairblock.network/ct/sdk-reference/supported-networks) | Mainnet: Arbitrum One 42161 `0xCAA6384D5Ac8b9111D482dd676BB890f2b6e9513`, Base 8453 `0xF90a80eef61e934CF20E5B4fa48FBe9F5fB58aED`, Ethereum 1 `0xa9661635cc97756190973Ef281d4529693EcAcD0`. Testnet: Stable 2201, Arc 5042002, Base Sepolia 84532, Ethereum Sepolia 11155111, Arbitrum Sepolia 421614, Tempo 42431. | docs commit 3a3fcd0, 2026-10-15 |
| Same repo, `ecosystem/supported-chains.mdx` | Lists Ethereum, Arbitrum and Base as "Live (Testnet)". This contradicts the mainnet table above, so the docs are not fully up to date. I trust the mainnet table and the SDK constants. | 2026-10-15 |
| Same repo, `ct/get-started/architecture.mdx` and `ct/how-it-works/confidential-transfers.mdx` | Three layers: FairyRing (encrypted ledger, homomorphic maths, ZK proof checks), a gateway contract per chain that locks tokens, and the Fairyport relayer, "operated by Fairblock". Deposit and withdrawal amounts are visible; transfer amounts are not. Transfers pay a 1 wei constant fee. Incoming money lands in a "pending" balance that must be applied before it can be spent. | 2026-10-15 |
| Same repo, `ct/how-it-works/compliance.mdx` | Perimeter screening (Predicate, Range), and a Fairblock admin who can freeze an account or force a withdrawal to the owner's own address. Selective disclosure runs through FairyRing's MPC identity-based encryption. | 2026-10-15 |
| Same repo, `ct/guides/apps/stabletrust-pro.mdx` | Stabletrust Pro: Fairblock's own payroll and treasury app. The organisation wallet sits in Turnkey secure enclaves with N-of-M approvals; Fairblock encrypts. Chains listed: Ethereum, Arbitrum, Base, Tempo, Arc, Noble AppLayer, Stable, FairyRing. USDC only. | 2026-10-15 |
| `Fairblock/stabletrust-sdk` (npm `@fairblock/stabletrust`, latest 2.0.17 published 2026-10-31) | `src/constants.js` holds the chain-to-contract table (no 4663 or 46630) and the contract ABI. `src/crypto.js` derives keys from one EIP-712 signature. `src/utils.js` limits amounts to 2 decimals. `src/ibe.js` and `src/backend.js` send IBE-encrypted transfer randomness to Fairblock's backend. | commit ff541ab, 2026-10-30 |
| Sourcify, Arbitrum One diamond `0xCAA6...9513` | Verified. `ConfidentialMirrorDiamond` (solc 0.8.28), an EIP-2535 diamond plus 17 facets. I read `AdminFacet`, `DepositFacet`, `TransferFacet`, `WithdrawFacet` and `AccountFacet` in full. For `ViewFacet`, `AnonymousAdminFacet`, `PredicateFacet` and the Predicate account, apply and withdraw facets I listed every function. The other anonymous facets were not read. Base mainnet and Arbitrum Sepolia returned no Sourcify match. | verified 2026-09-01 |
| Arbitrum One RPC | Diamond `owner()` is `0x67a649460b127593c5f2d5d591bb774f190317a8`, a Safe with a 3 of 5 threshold. No timelock was found in front of it. `predicateEnabled()` = false, `paused()` = false. | read 2026-12-01 |
| Robinhood Chain RPCs (`rpc.mainnet.chain.robinhood.com` chain 0x1237, `rpc.testnet.chain.robinhood.com` chain 0xb626) | Sanity check only: no code at the six Ethereum, Arbitrum and Base Fairblock addresses or at the owner Safe address. I did not query the Stable, Arc and Tempo addresses. | read 2026-12-01 |
| Web search "Fairblock Robinhood Chain" | No announcement or integration found. | 2026-12-01 |
| Audits (web search, Fairblock GitHub) | No published audit of the Stabletrust diamond or the confidential-transfer CosmWasm contracts. (Update 2026-12-02: a press article says CUSD is audited by Nethermind, with no report or scope; see section 0.) Zellic assessed FairyRing in Oct to Nov 2024 (https://reports.zellic.io/publications/fairyring). The repos `arbitrum-contracts-audit` (Stylus IBE), `loan-auction-audit` and `debid-audit` cover other products. | 2026-12-01 |
| SaveEZ repo | `docs/LAUNCH.md` mentions `web/scripts/fairblock-*.mjs` and `private-payday-e2e.mjs`, but they are no longer in `web/scripts`. The earlier test network cannot be named from the repo. | 2026-12-01 |

### What Fairblock offers, by product

| Offering | What it hides | Status | Fit for salaries | Source |
| --- | --- | --- | --- | --- |
| Stabletrust confidential transfers (SDK `@fairblock/stabletrust`) | Balances and transfer amounts (Twisted ElGamal plus ZK proofs, checked on FairyRing) | Mainnet on Ethereum, Arbitrum One, Base. Testnets listed above | **Yes**, the only fit | `ct/` docs, SDK constants |
| Unlinkable (anonymous) transfers via the Fairycloak relay | Also hides the sender address | Early access, invite only, needs a relay URL and API key | Not needed; makes compliance harder | SDK README, `confidential-transfers/technical-overview.mdx` |
| Stabletrust Pro | Same, with a Turnkey enclave wallet and N-of-M approvals | Live app, USDC only | No: custodial | `ct/guides/apps/stabletrust-pro.mdx` |
| Stabletrust API | Same, as a hosted HTTP service for agents | Live | No: a server signs | `Fairblock/stabletrust-api` README |
| CUSD | A confidential USD stablecoin (PYUSDx backed) | Live | No: a different token from USDG | `ct/guides/apps/cusd-overview.mdx` |
| Compliance Dashboard | Scoped auditor decryption | Invite only | Auditor path (section 6) | `ct/guides/apps/compliance-dashboard-app.mdx` |
| PEP: threshold IBE, conditional decryption, sealed bids, randomness | Hides a transaction **until** a condition (block height, ID). After that it is public | FairyRing testnet and mainnet. EVM use needs the precompile at `0x94` compiled into the chain's node (educational Orbit tutorial) or Stylus contracts | No: amounts become public, and Robinhood Chain would have to change its node | `pep/guides/build/platform-setup/evm-arbitrum.mdx` |

The older Fairblock products are not relevant to hiding salaries: FairyRing PEP (encrypted transactions against front-running), the `GatewayContract` repo (relays decryption keys for verifiable randomness) and the Arbitrum Stylus IBE contracts. They hide a transaction until a condition is met. After that the amounts are public.

---

## 3. How Fairblock confidential transfers really work (from the verified code)

These points come from the verified Arbitrum One sources (`DepositFacet.sol`, `TransferFacet.sol`, `WithdrawFacet.sol`, `AccountFacet.sol`, `AdminFacet.sol`, `CMBase.sol`) and the SDK. "Not found" below means not found in the facets read (section 2).

1. **Account.** `createConfidentialAccount(elgamalPubkey, attestation)` registers a Twisted ElGamal public key for `msg.sender`. The SDK derives the key pair from an EIP-712 signature (`ConfidentialTokens` domain, purpose `homomorphic-key-derive-v1`) inside its WASM module. The key exists only in the browser.
2. **Deposit.** `deposit(token, amount, attestation)` pulls the tokens into the diamond (one shared pool, `locked[token]`) and emits `DepositRequested`. The amount is public. The account is now "pending" until the operator calls `depositResponse(...)` with the new encrypted balance. Only an address set with `setOperator` can make that call.
3. **Transfer.** `transferConfidential(recipient, token, proof, offchainZKP, attestation)` carries a ZK proof (well-formed ciphertext, amount in range, enough balance). The EVM contract only checks that the proof is not empty (`_validateProofPayload`). FairyRing checks the proof, and the operator posts the new ciphertexts through `transferConfidentialResponse`. A recipient under any restriction cannot receive. The recipient's amount arrives as "pending" and must be applied (`applyPending`) before it can be spent.
4. **Withdraw.** `withdraw(token, amount, proof, ...)` names a public amount. The tokens are only released when the operator calls `withdrawResponse(..., ok=true, ...)`. The money can only go to the account owner's own address.
5. **One step at a time.** The `gate` modifier refuses a new step while one is pending. A payday for N people is N transactions in a row, each waiting for FairyRing (usually about a minute; the existing UI allows up to 15 minutes).
6. **Precision.** Amounts are kept with 2 decimals (`toContractScale`), so salaries move in whole cents.
7. **Selective disclosure.** After each transfer the SDK IBE-encrypts the proof randomness to the identity "address + ElGamal key" under FairyRing's MPC master key. It posts that, with sender, recipient, token and tx hash, to `stabletrust-backend-api.fairblock.network`. FairyRing's keyper threshold can later release the decryption key for that identity to an auditor approved in Fairblock's Compliance Dashboard. The employer does not hold a separate auditor key; Fairblock's dashboard and FairyRing hold that path.
8. **Admin powers** (Safe 3 of 5 on Arbitrum):
   - `diamondCut` replaces any code, with no timelock seen.
   - `setOperator` chooses who can finish steps.
   - `pause()` stops every step, withdrawals and their responses included.
   - `banAccountFull` blocks an account entirely, withdrawals included. A `PARTIAL` ban still allows withdrawing.
   - `setFeeConfig` can change fees at any time: a fixed fee per transfer and per withdrawal, plus a withdrawal percentage up to just under 100%.
   - `setTokenConfig(token, supported, mul)` chooses which tokens are accepted and the scale multiplier between the token and the 2-decimal ledger.
9. **Operator powers.** Beyond finishing steps, the operator can call `syncAccountState`, which overwrites any account's encrypted balances, pending state and even its ElGamal public key. `withdrawResponse` releases tokens from the shared pool on the operator's `ok` alone. The contract checks only that it matches the user's own request and that the pool holds enough. A wrong or compromised operator key can therefore let one account withdraw more than it owns, at the cost of everyone else in the pool.
10. **No user escape hatch found.** There is no cancel or timeout. If the operator never answers, the step stays pending and the tokens stay in the diamond.
11. **Forced withdrawal.** Fairblock's compliance page says an admin can "force the balance to withdraw" to the owner's address. I found no such function in `AdminFacet` or the other facets read. It may sit in an unread facet, or be done through the operator. Ask Fairblock.
12. **Predicate screening is off.** The SDK sends an empty attestation (`src/predicate-contract.js`), and `predicateEnabled()` returns false on the Arbitrum One diamond (read 2026-12-01).

---

## 4. What can and cannot be private

| Item | With Fairblock (architecture A below) |
| --- | --- |
| Each salary amount | **Private.** Only the payer and the payee can decrypt it (plus a Fairblock-approved auditor through the Compliance Dashboard). |
| Employer's private balance | **Private** after deposit. |
| Employee's private balance | **Private** until withdrawn. |
| Who pays whom (employer and employee addresses) | **Public.** Addresses and the payment graph are visible. Fairblock's unlinkable mode (Fairycloak relay) is invite-only and not used here. |
| Number of people paid, and when | **Public** (one transaction per payee, with timestamps). |
| Employer deposits into the private balance | **Public** amount. With one employee, deposit = salary. Mitigation: pre-fund several months or round amounts, and pay several people per payday. |
| Employee withdrawals | **Public** amount. Mitigation: withdraw only what you invest, keep the rest private. |
| SIP share | **Public** once bought. The share is withdrawn and then bought into the vault through SaveEZ's normal routes, and vault holdings are public. The salary stays hidden if the rest stays private. |
| Gas payer | **Public** (the sender's own wallet). |
| Total payroll | Roughly visible from employer deposits over time. |

---

## 5. Architectures compared

### A. Client-side Stabletrust beside the Payroll contract (already built, recommended)

- The employer turns on private pay (one signature), tops up a private balance (public deposit) and pays each team member with an encrypted transfer from the browser. Members collect: withdraw the share to invest, wait for Fairblock, then buy one-time into their own vault (no SaveEZ fee). The rest can stay private.
- The normal Payroll contract keeps working for anyone not set up for private pay. One "Pay all" list has a Private tick per person.
- **Pros:** no new SaveEZ contract and no SaveEZ custody. Keys stay in each browser. Uses Fairblock's supported SDK path. It is already written and was tried on a test network.
- **Cons:** needs Fairblock on Robinhood Chain. One signature and one wait per private payee. No recurring schedules (see below). Funds sit in Fairblock's pooled, upgradeable contract (section 7).
- **Recurring schedules and the keeper cannot work here.** Each transfer needs a proof made with the employer's private key, from the employer's own address. The SaveEZ keeper cannot send it, and must never hold that key. Private pay is "once, now" only.

### B. A SaveEZ contract that owns a Fairblock account (PrivatePayroll treasury)

- `PrivatePayroll.sol` would call `createConfidentialAccount` and `deposit` itself. The employer would make proofs off chain and pass them through the contract's `transferConfidential`. The contract would enforce payroll rules, for example: recipients must be registered team members, and money can only go back to the employer.
- **Pros:** payroll rules enforced on chain, not just in the UI.
- **Cons:**
  - Still needs Fairblock on the chain, and Fairblock must confirm that FairyRing and the SDK accept a contract as the account holder. The SDK derives keys from an EIP-712 signature by the account address, which a contract cannot give, so key handling would leave the SDK's supported path.
  - Adds a SaveEZ contract that touches pooled third-party custody.
  - The proof is bound to the current encrypted balance, so the keeper still cannot pre-sign payments. That means no schedules either.
- **Verdict:** reconsider only after A runs on testnet 46630 and Fairblock confirms that contract accounts are supported.

### C. Fairblock's hosted products (Stabletrust Pro, Stabletrust API)

- Pro puts the organisation wallet in Turnkey enclaves. The API is a hosted service for agents and backends.
- **Verdict: reject.** Custody leaves the person, against "a vault only they control". It is not on Robinhood Chain and is USDC only.

### Rejected outright

- **Pay privately on Arbitrum or Base, then bridge to Robinhood Chain.** Wrong chain and wrong cash token (USDC, not USDG). The bridge step reveals the amount anyway. It is real money on networks SaveEZ does not support.
- **Build our own encrypted token on Robinhood Chain** (Twisted ElGamal with a Solidity ZK verifier, or Zama or Inco FHE). It would not be Fairblock, it would be new unaudited cryptography, and none of those vendors run on Robinhood Chain either.

**Recommendation: A.** It is built, keeps keys with each person and adds no SaveEZ contract. Turn it on only after a Fairblock deployment on 46630 has been tested end to end, then the same on 4663 with a small real payment made by the owner.

---

## 6. Key management (who can decrypt what)

| Who | Can decrypt |
| --- | --- |
| Employee | Their own balance and every amount they received, using a key from one wallet signature, in their browser. |
| Employer | Their own private balance and every amount they sent. |
| Auditor or regulator | Only through Fairblock's Compliance Dashboard (invite only, access granted by Fairblock admins, scoped by chain, token and address). FairyRing releases per-identity IBE keys. This depends on the SDK posting encrypted randomness to Fairblock's backend; if that post fails, the transfer still goes through but no dashboard record exists. |
| SaveEZ | Nothing. SaveEZ holds no keys and runs no server for this. The payday log with names and amounts lives only in the person's browser (`localStorage`), with a CSV export for their accountant. |
| Fairblock | Cannot read amounts by itself without the MPC threshold. It does see the metadata posted to its backend (addresses, token, tx hash). |

Phishing note (already in `docs/audit/WEB.md`): the key-derivation signature is a normal EIP-712 request. A malicious site that gets the same signature can derive the same key and read balances, but it cannot move funds. Moving funds needs a transaction from the wallet. Review this before mainnet.

---

## 7. Conflicts with SaveEZ rules (must be shown to users)

These are Fairblock's design choices, not SaveEZ code, but they touch rules in CLAUDE.md:

1. **Pooling.** Private balances are one shared token pool in Fairblock's contract. SaveEZ's "never pool funds" applies to SaveEZ contracts, which stay unchanged, but users must be told their private balance is held by Fairblock's contract, not their SaveEZ vault.
2. **Upgradeable with an owner.** A 3 of 5 Safe can replace the contract's code (`diamondCut`), with no timelock seen. In theory that can move pooled funds. This is the opposite of SaveEZ's "no admin may move funds".
3. **Exits can be blocked by Fairblock.** `pause()` and a full account ban stop withdrawals, and there is no escape hatch if the operator stops answering. SaveEZ's own rule (never block exits with SaveEZ safeguards) still holds: SaveEZ must never add a SaveEZ-side block on Fairblock withdrawals.
4. **Fees are mutable.** Fairblock can change transfer and withdrawal fees at any time. These are Fairblock's fees, not SaveEZ fees. SaveEZ adds no fee on private pay, and must show Fairblock's live fee before each withdrawal (the code already calls `getWithdrawalFeeQuote`).
5. **Trust in the operator.** Balances and releases rest on the operator's callback, and the operator can rewrite account state (`syncAccountState`). An older docs page (`confidential-transfers/technical-overview.mdx`) says "IBC light-client verification", but the verified code shows a trusted `onlyOperator` role. Trust the code.

Suggested user copy (plain, no jargon): "Private pay is held by Fairblock, not your SaveEZ vault. Fairblock can pause it. Move pay you want to invest into your vault when you collect."

---

## 7a. Threat model (architecture A)

| Threat | Who | Impact | Mitigation or residual risk |
| --- | --- | --- | --- |
| Compromised or wrong operator key | Fairblock relayer, or whoever steals its key | Can approve withdrawals beyond an account's balance, draining the shared pool. Can rewrite balances (`syncAccountState`). Can stall every step | Not mitigable by SaveEZ. Ask Fairblock about key custody, monitoring and a cap. Advise users to keep only what they need in the private balance |
| Malicious upgrade | Diamond owner (3 of 5 Safe on Arbitrum) | `diamondCut` can replace code and take pooled funds | Ask for a timelock and for the owner set on Robinhood Chain. Show users the warning in section 7 |
| Pause or ban | Diamond owner | Withdrawals blocked, with no escape hatch | Disclose. SaveEZ never adds its own block on exits |
| FairyRing threshold collusion | FairyRing keypers | Can derive IBE keys and reveal amounts (the disclosure path) | Inherent to the design. Amounts only; funds cannot move this way |
| Fairblock backend data | Fairblock | Sees sender, recipient, token and tx hash of each transfer (not amounts) | Disclose in the privacy notice |
| Opaque proof engine | Supply chain (SDK WASM, npm package) | Malicious WASM could leak the private key or make bad proofs. Running it needs `'wasm-unsafe-eval'` in the CSP | Pin the exact version (already 2.0.17), review diffs on upgrade, and allow WASM only on builds where private pay is on |
| Key-derivation phishing | A malicious site | Gets the same EIP-712 signature and can read balances (not move funds) | Show the domain and purpose in the UI before signing. Review before mainnet |
| Device data | Anyone with the browser profile | The payday log has names and amounts in `localStorage` | Already device-only. Offer "clear log" and the CSV export |
| Inference from public amounts | Anyone | Salaries guessed from deposits, withdrawals and headcount, especially in small teams | Pre-fund irregular amounts, pay several people per payday, collect only the invest share |
| Rounding | Anyone | Sub-cent salary amounts are dropped | The UI already rounds to cents and refuses non-cent amounts |
| SaveEZ server | SaveEZ | None: SaveEZ holds no key, runs no relayer and stores no amounts | Keep it that way. The agent API must not build private-pay steps, since they need the browser-held key |

---

## 8. Compliance hooks

- **Jurisdiction safeguards stay on.** Private pay moves cash (USDG) only. The invest step after collecting goes through SaveEZ's normal buy routes, which keep the self-attestation and `geoGuard` on mainnet builds. Turning on private pay should reuse the same attestation gate as the rest of the app.
- **Exits never blocked by SaveEZ.** Collect and withdraw from the private balance must never be gated by the jurisdiction check, matching Withdraw, Repay and Sell.
- **Screening.** Fairblock's Predicate screening is off on chain today (`predicateEnabled()` false on Arbitrum One). The issuer (Paxos for USDG) keeps its own freeze controls.
- **Records.** The device-only payday log and CSV give employers and employees their own books. Fairblock's dashboard is the auditor path.
- **Legal.** Encrypted salaries may change payroll reporting duties. Include this in the legal review already required before launch.

---

## 9. What the owner must get from Fairblock

1. **Testnet first:** a Stabletrust (ConfidentialMirror) deployment on Robinhood Chain testnet **46630**, with SaveEZ's test USDG `0x2807f28576cD6089c5359b8E9CB100bDbA311934` enabled (`setTokenConfig` with the right multiplier for a 6-decimal token).
2. **Operator and relayer coverage** for 46630 (and later 4663), plus FairyRing and backend support for the chain. The SDK's backend table `CHAIN_KEY_BY_ID` has no entry for these chain ids today.
3. **Mainnet:** a deployment on **4663** with USDG `0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168` enabled. Ideally also an SDK release that adds 46630 and 4663 to `STABLETRUST_CONTRACTS_BY_CHAIN_ID`. Until then SaveEZ can pass the address explicitly.
4. **Source verification** of the diamond and every facet on Robinhood Chain's Blockscout (and Sourcify).
5. **Governance answers:** who owns the diamond on Robinhood Chain, is there a timelock on `diamondCut`, `setOperator` and `setFeeConfig`, and what happens to funds if the operator stops. Ask for a user escape hatch (withdraw after a timeout).
6. **Fee schedule** on Robinhood Chain (fee token, transfer fee, withdrawal fee and percentage) and a commitment on notice before changes.
7. **Audits** of the diamond facets, the FairyRing confidential-transfer contracts and the proof WASM. None is published; the only public one is Zellic's 2024 FairyRing assessment. Also ask for the Nethermind CUSD audit report a press article mentions (section 0) and whether its scope covers the Stabletrust diamond. Also ask how `syncAccountState` is controlled, and where the forced withdrawal described in their compliance docs is implemented.
8. **Compliance:** Predicate status on this chain, and whether SaveEZ employers can get scoped auditor access in the Compliance Dashboard for their own team.
9. **Optional:** whether contract accounts are supported (architecture B), and Fairycloak relay access (needed for a one-click payday without one signature per payee).

API keys: none are needed for normal (non-anonymous) confidential transfers. Fairycloak and the IPFS proof upload are the only parts that need keys from Fairblock.

---

## 10. Exact next steps

1. **Owner:** contact Fairblock (https://build.fairblock.network/ or https://www.fairblock.network/contact) with the list in section 9. Ask for testnet 46630 first.
2. **When a 46630 address exists, an engineer does this** (no UI page edits needed):
   - Make `FAIRBLOCK_ON_THIS_CHAIN` in `web/lib/confidential.ts` chain-aware: true only for chain ids with a published Fairblock address. Keep it a code constant, never an environment variable.
   - Pass the published diamond address explicitly to `new ConfidentialTransferClient(RPC, address, CHAIN_ID)`, because the SDK's table has no entry for 46630.
   - Re-allow Fairblock's endpoints and `'wasm-unsafe-eval'` in `web/lib/security-headers.ts`, scoped to that build.
   - Re-check the diamond on chain first: owner, operator, the token config for test USDG, and the fee config.
3. **Testnet end-to-end test with throwaway testnet keys:**
   - Turn on private pay for an employer and two members, then fund with the faucet.
   - Run one private payday.
   - Have each member collect with a 20% invest share and keep the rest private.
   - Confirm on the explorer that only deposit and withdrawal amounts show.
   - Confirm each person can decrypt their own amount.
4. **Update the docs:** `docs-site/src/pages/13-private-pay.html`, `README.md` and `docs/LAUNCH.md` stop saying "off" for testnet. Add Fairblock's contract to the third-party list in `docs/SECURITY-AUDIT.md`, and add the user copy from section 7.
5. **Mainnet:** only after Fairblock deploys on 4663 with USDG, the answers in section 9 are acceptable, and the legal review covers private salaries. The owner (never an assistant) makes a small real payment first.
6. **Revisit architecture B** only if Fairblock confirms that contract accounts are supported and the on-chain payroll rules are worth the extra contract.
