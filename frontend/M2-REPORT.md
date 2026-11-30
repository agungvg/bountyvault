# BountyVault — M2 Report (frontend + Fuji verification)

**Date:** 2026-11-29 ~15:14–16:00 WIB
**Scope:** M2 (brief §7). Fuji testnet ONLY (chain 43113). No mainnet, no real money, no Team1 submission.
**Project dir:** `~/workspace/grants/team1/bountyvault/frontend/`
**Contracts (unchanged, M1):** Factory `0x7c5ee408307dD6a149eFC38a74f3AC5a8eDb06c9`, vaults `0x7A6E…79D2` / `0x8267…8508` / `0x1e06…9FBA`. No redeploy.

## Build — PASS

- `npm run build`: **PASS** — static export (`output: 'export'`), route `/` 93.6 kB, First Load JS 300 kB.
- `npm install` added 574 packages (~7 min on this VM).
- Two build issues found + fixed during the build:
  1. wagmi's `wagmi/connectors` barrel pulls `@base-org/account` → `@coinbase/cdp-sdk` → missing `@x402/evm` / `@x402/svm`. Fixed by installing those two optional deps (`npm i @x402/evm @x402/svm`, +15 packages). A warning about `@react-native-async-storage/async-storage` (via `@metamask/sdk`) remains at compile time — warning only, build succeeds.
  2. viem `multicall` needs a chain with `contracts.multicall3` configured. My first custom `defineChain` Fuji lacked it → `ChainDoesNotSupportContract`. Fixed by using viem's built-in `avalancheFuji` (Multicall3 `0xca11bde05977b3631167028862bE2a173976CA11`). A test-only parseAbi flat-tuple declaration also decoded `getProgram` wrong (IntegerOutOfRangeError); the app uses the real artifact ABI (tuple output) and decodes correctly.
- Reads are now batched multicalls (was ~30 sequential reads, too slow for a phone).

## Design — references studied, what was taken

Skills read in full before building: `frontend-design`, `design-taste-frontend`, `better-ui`, `better-layout`, `better-typography`, `better-colors` (all under `~/workspace/custom-skills/`).

| Reference | What was taken (look, not code or branding) |
|---|---|
| Hats Finance (hats.finance) | Site itself is DOWN — fetched 2026-11-29, "Application error: a server-side exception has occurred" (consistent with the Dec 2025 hosted shutdown in the brief). Nothing to take visually; the M0 contract study stands. |
| Immunefi (immunefi.com) | Plain copy that says what is sold, big trust numbers, FAQ in plain language. Taken: the hero states the value plainly ("The money is locked before you hunt."), a stats band with hard on-chain numbers, and an "Honest limits (v1)" footer block instead of marketing claims. |
| Snowdrift (snowdrift-aval.vercel.app) | Two-engine framing, a stats row, "non-custodial escrow" as the lead message, Avalanche C-Chain + Team1 grant identity on the page. Taken: stats row + escrow-first messaging + Fuji/testnet identity in the nav. |
| Nyan console (nyan-six-zeta.vercel.app) | Wallet-connect patterns only (wagmi + injected connector, chain switch prompt) — no code forked, no visuals copied. |

**Design plan (applied):** dark security-vault — bg `#0A0F0C`, panel `#101713`, 1px structural borders `#223129`, text `#E9F1EB`, muted `#93A89A`; one restrained brand red `#E84142` (Avalanche; primary CTA + Critical tier) + mint `#2FD6A3` (locked funds / paid / Live). Severity colours: Critical red, High orange `#F97316`, Medium yellow `#EAB308`, Low slate `#7C8DA6`. Type: Space Grotesk (display), Inter (body), JetBrains Mono (hashes/addresses/numbers, tabular-nums). Radius 12px cards / 8px controls (sharp-ish, fintech). No gradient washes, no violet, no all-caps eyebrow labels. Hunter-first: the hero's first numbers are the locked pool (live on-chain), then tiers, deadline, scope — a hunter sees the money before anything else.

**Eye-check (headless Chrome, `~/workspace/tools/chrome/chrome.sh`, local server on 127.0.0.1:8931):**
- Desktop 1440px: hero, stats, How-it-works (3 numbered steps — a real sequence, so numbering is honest), program cards, footer — all read clean, no overlaps, no cramped text.
- Mobile 390px: first pass the nav overflowed (Connect button cut off). Fixed: Fuji pill hidden + tighter nav padding below 860px. Re-shot: nav fits, stats 2-column, no horizontal overflow.
- Two real bugs found by the eye-check and fixed: (1) stats showed `0` while loading — now show `…` until the read resolves; (2) on-chain reads were sequential (~30 calls, too slow) — now batched multicalls; (3) the submit button on an underfunded program read "Submit a report" while disabled — now reads "Top up to go live".
- Screenshots saved in `frontend/shots/`: `home-1440e.png` (hero + live stats), `programs-1440.png` (full page incl. all 3 program cards), `home-390c.png` (mobile).

## Pages / flows built (all against Fuji, viem + wagmi injected wallet)

- **Browse programs** — reads the factory (`vaultCount` + `vaults(i)`) then every vault's programs + submissions via multicall. Read-only browsing needs no wallet. Shows live/closed, pool size, tiers, deadline, scope CID, project, submission counts, Snowtrace links.
- **Create program** — two wallet steps (deliberate: the factory must not own the program): 1) `createVault()` → "Find my new vault" reads the new address from the factory; 2) `createProgram(scopeCid, tiers, deadline, pubkey)` + fund on that vault (empty-vault cards on the Programs tab). Includes a "Generate a keypair" button (secp256k1, private key shown once with a save-it-now warning).
- **Submit report** — report text → `keccak256` hash shown live → ECIES-encrypt to the project's public key → compute IPFS CID → try pin → `submitReport(programId, hash, cid)`. Shows hash + CID + pin status + tx + Snowtrace link + download-encrypted-report button.
- **Review queue (project view)** — pending submissions for the connected project's programs, approve (severity select → immediate payout shown) / reject (reason). Also top-up pool and extend deadline (+7d) from the program detail view.
- Every write shows preview → tx hash → Snowtrace link → refresh prompt. `TxStatus` waits for the receipt and reports confirmed block or failure.

## Encryption + IPFS — what is actually live

- **Encryption: `eciesjs` 0.5.1** (maintained; latest release 2026-11-28). ECIES/secp256k1, standard library, no hand-rolled crypto. Verified in Node before building: encrypt with the M1 demo pubkey (`0279be…`, compressed secp256k1) → 118 bytes for a 21-byte report; fresh-keypair round-trip decrypt returns the exact plaintext.
- **IPFS CID: real, computed locally.** `ipfs-unixfs-importer` + `blockstore-core` compute the UnixFS CID of the ciphertext bytes in the browser (verified in Node: deterministic `bafkrei…` CIDv1 — modern default, same bytes → same CID, verifiable against any Kubo node). The demo programs' pubkey is the secp256k1 generator point, so their reports are encryptable but decryptable by nobody — noted in the UI copy only implicitly; demo programs are placeholders.
- **Pinning: NOT live to any public node — stated honestly in the UI, never faked.** Tested 2026-11-29: `ipfs.io/api/v0/add` refuses Kubo RPC ("Kubo RPC is not here"), `dweb.link/api/v0/add` blocked, `api.web3.storage/upload` 401 (needs token), local Kubo download from `dist.ipfs.tech` failed (unreachable from this VM, 60s timeout). Pinata needs a JWT (account + key — not created, needs no Lyso login for the app to try it: the app attempts Pinata only when `NEXT_PUBLIC_PINATA_JWT` is set at build time, then local Kubo `127.0.0.1:5001`, then reports `pinned: false` with the reason). The submit UI shows "Not pinned to a public node (no pinning route configured). The CID above is the real content address — keep the ciphertext file safe…" plus a download button. **To make pinning real at M3:** create a free Pinata account, set `NEXT_PUBLIC_PINATA_JWT`, rebuild, redeploy — or run a Kubo node and pin the demo ciphertexts. No paid service, no account created, no Lyso login used.
- **Wallet:** wagmi injected connector only (MetaMask / Core / Rabby). No WalletConnect project id provisioned; no seed/private key ever asked for.

## Verification against Fuji contracts (live numbers)

Verified in Node with viem (real artifact ABI) + in headless Chrome against the built site:
- Vault 1 `0x7A6E…79D2`: program 0, locked **0.5 AVAX**, paidOut **1.0 AVAX**, tiers 1.0/0.5/0.2/0.05, `isLive == false` (locked dropped below the 1.0 Critical tier after the M1 payout — correct), submission 0 hunter `0x9Fd06A…`, status Approved.
- Vault 2 `0x8267…8508`: program 0, locked **1.0 AVAX**, tiers 0.5/0.25/0.1/0.05, Live.
- Vault 3 `0x1e06…9FBA`: closed, 0 AVAX.
- Site hero stats read from the same calls: **1.5 AVAX locked · 1 live program · 1 AVAX paid out · 0 pending** — matches the M1 report exactly (screenshot `home-1440e.png`).
- Write flows (create / submit / approve / reject) are wired to the same ABIs and show tx + Snowtrace links, but were NOT executed from the browser in M2 (no wallet in headless Chrome; M1 already proved the same calls on-chain from cast/forge). A live wallet walkthrough is the first check after deploy.

## Deploy — BLOCKED on the Vercel credential (needs Lyso)

- **Live URL: none yet.** The deploy script is ready: `frontend/deploy-vercel.py` (multi-file version of the `custom.vercel` helper pattern — uploads all 39 files in `out/` via `POST /v2/files` with sha1 digests, then creates the deployment; project `bountyvault`, team `rugs3`, production target).
- **Blocker, verified twice:** `GET /v9/projects/bountyvault?teamId=rugs3` → **HTTP 403 `{"error":{"code":"forbidden","message":"Not authorized"}}`**. The connector's own documented probe (`vercel_deploy.py --project nyan --team rugs3 --file /dev/null --target preview`) fails the same way (HTTP 403) — so the stored `custom.vercel` token itself is rejected, not my script. Per the connector doc, a reconnect was requested (capture link in the parent's report — Vercel API token, bearer header, `api.vercel.com`).
- **Exact command once the token is reconnected:**
  ```sh
  cd ~/workspace/grants/team1/bountyvault/frontend && python3 deploy-vercel.py --target production
  ```
  It creates the `bountyvault` project if missing, uploads `out/`, creates a production deployment, polls until READY and prints the URL. Then verify: pages load, wallet connect works, browse shows the 3 Fuji vaults with the numbers above.
- Local build proof stands in the meantime: `npm run build` passes; site verified locally at `http://127.0.0.1:8931/` (temporary `python3 -m http.server`, stopped after verification).

## What remains for M3 (mainnet)

- Deploy this frontend to Vercel (blocked only on the token reconnect above).
- Live-wallet walkthrough on the deployed URL: create program → submit → approve on Fuji.
- M3 mainnet ship — **still blocked on real AVAX funding** (~$5–10: deploy gas + 1–2 demo pools; Lyso's main wallet near-empty, brief §8.1). Do not start M3 before that funding lands.
- Real IPFS pinning (Pinata JWT at build time) before the mainnet demo, so demo submissions are retrievable.
- M4 application only on Lyso's tap, after the live-browser form-field check (M0 found no fields in the fetched page text).

## Files

- `~/workspace/grants/team1/bountyvault/frontend/` — Next.js app (`app/`, `src/lib/`, `deploy-vercel.py`, `package.json`, `next.config.mjs`)
- `~/workspace/grants/team1/bountyvault/frontend/shots/` — `home-1440e.png`, `programs-1440.png`, `home-390c.png`
- `~/workspace/grants/team1/bountyvault/frontend/M2-REPORT.md` — this file
- `~/workspace/grants/team1/bountyvault/frontend/out/` — static build output (39 files, 1.9 MB), ready to deploy
