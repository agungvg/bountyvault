# BountyVault

On-chain bug bounty escrow for Avalanche C-Chain (Team1 Mini Grants build).

A project locks AVAX in a vault, hunters submit reports as an on-chain hash
commit (keccak256 of the plaintext) plus the IPFS CID of the report ciphertext
(encrypted to the project's public key), and the contract pays the fixed
severity tier immediately on approval. No platform in the middle.

## Status

- **M0** — setup + references: see `M0-REPORT.md`
- **M1** — contracts + Fuji deploy + end-to-end flow: see `M1-REPORT.md`
- **M2** — frontend (Next.js + viem) built, `npm run build` passes: see `frontend/M2-REPORT.md`
- **Testnet only (Fuji, chain 43113). No mainnet deployment.**

Live on Fuji (chain 43113): Factory `0x7c5ee408307dD6a149eFC38a74f3AC5a8eDb06c9`, vaults `0x7A6E2b7A2A64285e00f8506D0E1d2D9c695179D2` / `0x8267c3d10174Ea207F4a23D380d9D23B700d8508` / `0x1e0604ab9693Bf8C5F841A1169A15e1f3F369fBA` — 1.5 AVAX locked, 1 live program, 1 AVAX paid out (M1 end-to-end flow).

## Layout

- `src/BountyVault.sol` — vault + programs + submissions (native AVAX, v1)
- `src/BountyVaultFactory.sol` — deploys one vault per program, tracks them
- `test/BountyVault.t.sol` — 28 unit tests
- `test/BountyVaultInvariant.t.sol` — 2 invariant tests (bounded 32 runs x depth 10)
- `script/Deploy.s.sol` — **Fuji only** (reverts on any other chainId)
- `frontend/` — Next.js + viem app (browse / create / submit encrypted report / review queue). **Vercel Root Directory for import is `frontend/`** — the repo root is the Foundry project.
- `M0-REPORT.md`, `M1-REPORT.md`, `frontend/M2-REPORT.md` — milestone reports

## Run

```bash
forge build
forge test
# Fuji deploy (throwaway testnet key only, via env — never commit a key):
PRIVATE_KEY=$(python3 -c "import json; print(json.load(open('<keyfile>'))[0]['private_key'])") \
  forge script script/Deploy.s.sol \
  --rpc-url https://api.avax-test.network/ext/bc/C/rpc --broadcast
```

## Design notes

- One vault per program (factory deploys; the project creates the program on
  its fresh vault so ownership is attributed correctly).
- Fixed severity tiers, set at creation; a program is live only once funded
  to at least the Critical tier.
- First-submission-wins: the same report hash on the same program reverts.
- Pending-submission lock: no close/refund while any submission is unreviewed.
- v1 has no arbitrator — the project owner is the judge (stated openly).
- The judge explains the tier: `approveReport(submissionId, severity, rationaleCid)`
  takes an optional CID of a severity rationale (impact, why this tier, scope
  item). `""` means none. Rejections already record a reason; approvals now can
  too, so the reasoning behind a payout can't be rewritten after it is paid.
  The frontend builds a small JSON record (`frontend/src/lib/rationale.ts`) and
  gets its CID one of two ways:
  - default: computed locally and pinned with the same route as reports;
  - with `NEXT_PUBLIC_NIRIUM_AUDIT_URL` set (off by default, see
    `frontend/.env.example`): Nirium Audit Trail pins it with no key or JWT in
    the browser, free during beta, checkable at `nirium.xyz/verify`. "Private
    until fixed" makes only its sha-256 public; the project keeps the file and
    can publish it once the fix ships.
- Dependency-free contracts (own minimal reentrancy guard); see M0-REPORT.md
  for the OpenZeppelin install flag note. `lib/openzeppelin-contracts/` is
  intentionally NOT in this repo (unused, flagged install — nothing imports it).
