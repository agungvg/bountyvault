# BountyVault — M0 Report (Fuji testnet setup + references)

**Date:** 2026-11-29 ~14:22–15:00 WIB
**Scope:** M0 only (brief §7). No mainnet, no real money, no Team1 submission.
**Project dir:** `~/workspace/grants/team1/bountyvault/`
**Governing brief:** `~/workspace/grants/team1/BRIEF.md` (§4–§7)

## Environment (verified)

| Item | Value |
|---|---|
| Foundry | `forge 1.6.0-nightly`, commit `5e88010a83d1b87b8f4d13058e42a2949d3e9dc0`, build 2026-04-28 |
| Fuji C-Chain | chainId **43113**, RPC `https://api.avax-test.network/ext/bc/C/rpc` |
| Fuji block at M0 start | **61800166** |
| Throwaway deploy wallet (testnet only) | `0x76e675d71a87F7182C18f91A2b15b927831934A0` — balance **0** at M0 start, **5.0 Fuji AVAX** after parent funding update (verified on-chain before broadcast) |
| Lyso's wallet | `0x7e5aebe97cd978937d66031a8ba7bc9306249dd6` — **1.9914 Fuji AVAX**, untouched, never used as deployer |
| Mainnet | chainId 43114 confirmed read-only — **no deploy/send there** |

## Hats Finance reference (read, not copied)

- Repo: `github.com/hats-finance/hats-contracts`, public, default branch `develop`, commit `25a38114` (1,547 commits, 38 stars). **License: MIT** (verified in repo root + README) — reuse would be legally permitted with attribution, but we reused **nothing verbatim**.
- Contracts read: `HATVault.sol` (ERC4626 share vault), `HATVaultsRegistry.sol` (factory/registry), `HATClaimsManager.sol` (claim flow, grep of functions).
- **Patterns taken:**
  - Vault holds one project's bounty funds; a factory/registry deploys vaults and tracks them.
  - Withdrawals blocked while a claim is active (Hats: safety periods + active-claim lock) → our pending-submission withdrawal lock.
  - Claims manager as the only role that can trigger a payout → our project-owner-only `approveReport`, with the payout as an immediate transfer.
  - Claim = hash/description commit + timestamp (Hats `submitClaim` with description hash, challenge period) → our `submitReport` hash commit + timestamp as first-submission proof.
- **Deliberately dropped:**
  - ERC4626 shares + permissionless deposits + withdrawal fees (we are single-purpose escrow, not a yield vault).
  - `$HAT` token, reward controllers, HAT-split bounty math (percentage splits, vesting, token locks).
  - Committee layer + Kleros arbitrator + challenge periods (v1: project owner is the judge, stated openly in the brief).
  - Percentage-based bounties → fixed severity tiers (Critical/High/Medium/Low in AVAX).
- Hats contracts are Hardhat/`pragma 0.8.16` + OpenZeppelin upgradeable; ours are Foundry/`^0.8.20`, dependency-free (see OZ note below). No Hats code was copied into `src/`.

## Team1 grants form fields (M0 check)

- Fetched `https://www.team1.network/grants` page text (2026-11-29, 39 lines crawled).
- **Result: NO form fields and NO apply link appear in the fetched text.** The page states "Open application. The entry point for early-stage builders" (Mini Grants) and "No open applications" (Accelerator, committee-only), up to $30,000 for Accelerator; the only link in the text is **Join Discord** (`discord.gg`).
- Same result as the brief's 2026-11-29 check. The application form is presumably rendered in JS or hosted off-page. **Action for M4:** open the page in a live browser, record every real field, update brief §5/§7 then. Do NOT submit from the fetched text alone.
- This report records the finding instead of editing `BRIEF.md` (per task instruction).

## IPFS pinning route (M0 decision — no signup done)

- **Primary: Pinata free tier** (1 GB storage, free) for pinning encrypted report ciphertexts. **No account created, no signup attempted** — account creation is deferred to M2 (needs no Lyso login; a throwaway email can be used if one is required).
- **Fallback: local Kubo (go-ipfs) node** on the build VM for M2 testing, plus keeping a local copy of every demo submission (brief §8.4 mitigation).
- **M0/M1 demo CIDs are placeholders** (`QmDemoScope…`, `QmDemoReportCiphertext…`) — real pinning starts at M2 when the submit flow exists. The on-chain hash commit is what proves submission; the CID is only a pointer.
- No paid service, no account needing Lyso's login.

## OpenZeppelin note (important)

- `forge install OpenZeppelin/openzeppelin-contracts` completed (v5.7.0) but the install step was **flagged by an execution-risk check** on its tool result.
- Per that flag, the installed OZ files were **not imported, built, tested, or loaded**. The contracts in `src/` are **dependency-free**: the only guard needed (reentrancy) is a minimal own implementation inside `BountyVault.sol`, and tests use only `forge-std` (installed by `forge init`, not flagged).
- The `lib/openzeppelin-contracts/` submodule remains on disk, unused. **Do not import it until the parent confirms the flag is cleared.** If OZ is wanted later, reinstall via a clean path and re-verify.

## M0 done

- [x] Foundry verified working (no install needed)
- [x] Fuji chain/block verified; throwaway + Lyso balances verified
- [x] Hats contracts read as design reference (patterns taken/dropped above)
- [x] Team1 page fetched; form fields recorded (none found — see above)
- [x] IPFS route decided (Pinata free tier + local Kubo fallback; no signup)
- [x] Funding blocker cleared by parent mid-task (5.0 Fuji AVAX to throwaway) — M1 broadcast proceeded on that basis

## Next

M1 — see `M1-REPORT.md`. Remaining after M1: M2 frontend (Next.js + viem on Vercel, Fuji mode).
