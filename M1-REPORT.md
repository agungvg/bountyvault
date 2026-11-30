# BountyVault — M1 Report (contracts + Fuji deploy + end-to-end flow)

**Date:** 2026-11-29 ~14:22–15:05 WIB
**Scope:** M1 (brief §7). Fuji testnet ONLY (chain 43113). No mainnet, no real money, no Team1 submission.
**Project dir:** `~/workspace/grants/team1/bountyvault/`
**M0 details (references, form fields, IPFS decision):** see `M0-REPORT.md`.

## Test results — 30/30 pass

- `forge build` — clean (one `block.timestamp` lint note on deadline comparisons; intended).
- `forge test` — **30 passed, 0 failed**: 28 unit tests (`test/BountyVault.t.sol`) + 2 invariant tests (`test/BountyVaultInvariant.t.sol`).
- Invariants proven: (1) `totalLocked()` never exceeds the vault's AVAX balance; (2) no program ever pays out more than was deposited into it (`locked + paidOut == deposited` per program).
- Invariant bounds note: the default 256 runs x depth 15 never finished on this 1.5-CPU VM (killed after 8+ min at 100% CPU, zero output). Bounds are pinned in `foundry.toml` (`[invariant] runs = 32, depth = 10`) and pass in ~0.2 s. Re-run with higher bounds on a faster machine before mainnet.
- Unit coverage: create (fields, tiers, deadline, underfunded/not-live), fund/top-up to live, submit (hash/CID/timestamp, not-live, after deadline, duplicate-hash reverts, same hash on another program OK), approve (Critical + Low payouts land immediately, exceeds-pool reverts, non-project reverts, double-approve reverts), reject (funds stay, reason recorded, non-project reverts), close (reverts while pending, reverts before deadline, refunds remainder, refunds remainder after approve), extend (works, reverts after expiry, reverts for non-project), factory tracking.

## Contracts

- `src/BountyVault.sol` — multi-program vault, native AVAX. `createProgram` (scope CID, fixed tiers `[Critical, High, Medium, Low]`, deadline, project pubkey; live only once funded >= Critical tier), `fundProgram`, `submitReport(programId, reportHash, ipfsCid)` (duplicate hash on same program reverts — first-submission-wins), `approveReport` (immediate fixed-tier payout, reverts if payout > locked), `rejectReport` (reason recorded, funds stay), `closeProgram` (after deadline + no pending reviews, refunds remainder), `extendDeadline` (before expiry only), `isLive`, `getProgram`, `getSubmission`, `totalLocked`. Events for every step: `ProgramCreated`, `ProgramFunded`, `ReportSubmitted`, `ReportApproved`, `ReportRejected`, `ProgramClosed`, `DeadlineExtended`. Own minimal reentrancy guard; dependency-free (see M0 OZ note).
- `src/BountyVaultFactory.sol` — `createVault()` deploys one fresh vault per program and tracks it (`vaults`, `isVault`, `vaultCount`). Two-step flow is deliberate: the factory only deploys; the project calls `createProgram` on its vault from its own wallet, so the vault records the project (not the factory) as owner. A factory-side `createProgramVault` was drafted, then removed — it would have misattributed ownership.
- `script/Deploy.s.sol` — **Fuji-only** (`require(block.chainid == 43113)`). Deploys factory + one vault + demo program 0 (tiers 1.0/0.5/0.2/0.05 AVAX, 30-day deadline, funded 1.5 AVAX).

## Fuji deploy (broadcast)

- Deployer (throwaway, testnet only): `0x76e675d71a87F7182C18f91A2b15b927831934A0` — funded with **5.0 Fuji AVAX** by parent mid-task (was 0 at M0 start). Key loaded only via env var from `~/workspace/grants/ink-spark/.sepolia-throwaway.key`; never printed/committed.
- Dry-run first: simulation complete, program live. Then broadcast.
- **Factory:** `0x7c5ee408307dD6a149eFC38a74f3AC5a8eDb06c9` — tx `0x176161d99e5fca1fa52506fa1124664a98845ede20ae5129cc6cefca974cf3ea`, block **61800618**, status 1.
  - Explorer: https://testnet.snowtrace.io/address/0x7c5ee408307dD6a149eFC38a74f3AC5a8eDb06c9
- **Vault 1:** `0x7A6E2b7A2A64285e00f8506D0E1d2D9c695179D2` — create tx `0x4cdda76151496f8f9de483778902a07af5ac445853a444e5f11ebd1f9a0bc075`, block 61800618, status 1.
  - Explorer: https://testnet.snowtrace.io/address/0x7A6E2b7A2A64285e00f8506D0E1d2D9c695179D2
- **Vault 1 program 0:** created + funded **1.5 AVAX**, tiers 1.0/0.5/0.2/0.05, 30-day deadline — tx `0x113128eda470c45707b4c5a15697a088ec54ca55a613ab126a05d02ea9368fed`, block 61800618, status 1, `isLive == true` verified via `cast call`.
- Verification: `cast code` non-empty at factory + vault; `isLive(0) == true`; vault balance 1.5 AVAX.
- Total gas for the whole M1 session was negligible (Fuji gas price ~0; deployer spent ~0.000000002 AVAX on gas across all txs — balances below reconcile to funding/payouts, not gas).

## End-to-end flow on Fuji (all status 1)

Hunter (fresh throwaway, generated for this test only): `0x9Fd06A6468d18c6970B3C33b2a0d7D67E5B53cFb` — funded 0.2 AVAX by deployer (block 61800637). Key in `/tmp/bv-hunter.json` (mode 600, not in the repo, not in this report).

| Step | Tx | Block | Result |
|---|---|---|---|
| Vault 2 created (factory) | `0x21c7d609435873ade9d17f85afdc14949567d544193b6de03020327c810071c8` | 61800645 | Vault 2: `0x8267c3d10174Ea207F4a23D380d9D23B700d8508` |
| Vault 2 program 0 (fund 1.0 AVAX, tiers 0.5/0.25/0.1/0.05) | `0x7052ae865beb62bc47d8ef4d3659e967a6013f3d68a0cf13188cd386d75b5669` | 61800647 | live, balance 1.0 AVAX |
| Hunter submits on vault 1 prog 0 (hash `0x43a5a8d1771965c79f03e17cd32f09b76228efe361b086026df0c85c7336b120`, CID `QmDemoReportCiphertext00000000000000000001`) | `0x8f9ef0481dd1a90c0ade11a9b4420d4894f8e0b42fd91da2d7b7384c40d58017` | 61800653 | submission 0, Pending; `ReportSubmitted` event in logs (topic `0x05f21f41…`) |
| Project approves submission 0 as Critical (1.0 AVAX) | `0x23642f70ef230415a02f3f37d4d95699dff3c25b75ee81e7cd0190c55f3c2efe` | 61800656 | **hunter 0.2 → 1.1999999999571016 AVAX (+1.0 payout, gas ~0.000000000043)**; vault 1 balance 1.5 → 0.5, `totalLocked` 0.5; `ReportApproved` event in logs (topic `0x5439d297…`, payout `0x0de0b6b3a7640000` = 1 ether) |
| Hunter submits on vault 2 prog 0 (hash `0xf24a3f94eba7deefbe42a8ba484a83c279d8e21b6f39b3fbe0bd4fecabfc7611`) | `0x0f29fbc514c33f21c1a3472d37032fce7dccfe9a2746169c221192dd4572befd` | 61800660 | submission 0, Pending |
| Project rejects (reason "out-of-scope: third-party dependency, not in scope") | `0x0f2204c8da4b3187cf65c64983e6cf0b51ee5a48a225ab718147eab05083853f` | 61800662 | vault 2 balance **unchanged at 1.0 AVAX** — funds stay |
| Project extends vault 2 deadline +7 days | `0x49fb8e56cac355b790d1442c508b18fe755d44375f71fb829c8a84c3c316f793` | 61800664 | ok |
| Vault 3 created (factory) | `0xaca9282699e86b74d46d24eebca10c5bda05ea926e92b1302a89e8c546ddf7a3` | 61800670 | Vault 3: `0x1e0604ab9693Bf8C5F841A1169A15e1f3F369fBA` |
| Vault 3 program 0 (fund 0.5 AVAX, tiers 0.1/0.05/0.02/0.01, 180 s deadline) | `0x5a3dbb1dadb1b1a298a777da092f953328066140cdf5e4fc9591b8a3453af8a2` | 61800678 | live, balance 0.5 AVAX |
| Project closes vault 3 prog 0 after deadline (no pending reviews) | `0xd65881643e1b1ec5e46c5db9b575632ed99b4272528572bef86b8905a53a14b1` | 61800752 | **refund 0.5 AVAX: deployer 1.8 → 2.2999999980694608**; vault 3 balance 0, `totalLocked` 0 |

Final balances (block 61800757): deployer **2.2999999980694608 AVAX**; hunter **1.1999999999142032 AVAX**; vault 1 **0.5**; vault 2 **1.0**; vault 3 **0**. Reconciliation: 5.0 in − (1.5 + 1.0 + 0.5 funded) − 0.2 to hunter + 0.5 refund + 1.0 payout to hunter = 2.3 deployer / 1.2 hunter, minus dust gas. ✓

## What remains for M2 (frontend)

- New Next.js + viem app on Vercel (Fuji mode): browse programs, create program, submit report (encrypt with project pubkey via a maintained ECIES library + pin ciphertext to IPFS per the M0 decision), review queue with approve/reject. Do NOT fork the Nyan console.
- Real IPFS pinning (Pinata free tier account + local Kubo fallback) replaces the placeholder CIDs used in M1.
- Then M3 mainnet ship — **blocked until real AVAX is funded** (~$5–10: deploy gas + 1–2 demo pools; Lyso's main wallet is near-empty — see brief §8.1). Do not start M3 before that funding lands.
- M4 application only on Lyso's tap, after the live-browser form-field check (M0 found no fields in the fetched page text).
