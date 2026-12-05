// BountyVault — chain constants + read helpers. Fuji testnet ONLY (43113).
import { createPublicClient, http, type Address } from "viem";
import { avalancheFuji } from "viem/chains";
import { BOUNTY_VAULT_ABI, BOUNTY_FACTORY_ABI } from "./abi";

export const FUJI_CHAIN_ID = 43113;
export const FUJI_RPC = "https://api.avax-test.network/ext/bc/C/rpc";
export const SNOWTRACE = "https://testnet.snowtrace.io";

export const fujiChain = avalancheFuji; // viem's built-in Fuji incl. Multicall3

export const FACTORY_ADDRESS =
  "0x7c5ee408307dD6a149eFC38a74f3AC5a8eDb06c9" as Address;

// Vaults deployed in M1 (known good; the browse view also discovers new
// vaults from the factory, so programs created in-app show up too).
export const KNOWN_VAULTS = [
  "0x7A6E2b7A2A64285e00f8506D0E1d2D9c695179D2",
  "0x8267c3d10174Ea207F4a23D380d9D23B700d8508",
  "0x1e0604ab9693Bf8C5F841A1169A15e1f3F369fBA",
] as Address[];

export const publicClient = createPublicClient({
  chain: fujiChain,
  transport: http(FUJI_RPC),
});

export const SEVERITY_NAMES = ["Critical", "High", "Medium", "Low"] as const;
export const SEVERITY_COLORS = ["#E84142", "#F97316", "#EAB308", "#7C8DA6"] as const;

export interface ProgramView {
  vault: Address;
  programId: number;
  project: Address;
  scopeCid: string;
  projectPubKey: string; // 0x hex
  tiers: bigint[]; // [Critical, High, Medium, Low] in wei
  deadline: number; // unix seconds
  locked: bigint;
  paidOut: bigint;
  pendingCount: number;
  closed: boolean;
  live: boolean;
  vaultBalance: bigint;
}

export interface SubmissionView {
  vault: Address;
  submissionId: number;
  programId: number;
  hunter: Address;
  reportHash: string;
  ipfsCid: string;
  submittedAt: number;
  status: number; // 0 Pending, 1 Approved, 2 Rejected
  severity: number;
  reason: string;
  rationaleCid: string; // set on approval, "" when none was given
}

export function shortAddr(a: string): string {
  return a.length > 13 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export function formatAvax(wei: bigint): string {
  const n = Number(wei) / 1e18;
  return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function formatDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function deadlineLabel(ts: number, closed: boolean): string {
  if (closed) return "Closed";
  const left = ts - Date.now() / 1000;
  if (left <= 0) return "Expired";
  const days = Math.floor(left / 86400);
  if (days >= 1) return `${days}d left`;
  const hours = Math.floor(left / 3600);
  return `${hours}h left`;
}

async function readVaultPrograms(vault: Address): Promise<{
  programs: ProgramView[];
  submissions: SubmissionView[];
  programCount: number;
}> {
  const [counts, vaultBalance] = await Promise.all([
    publicClient.multicall({
      contracts: [
        { address: vault, abi: BOUNTY_VAULT_ABI, functionName: "programCount" },
        { address: vault, abi: BOUNTY_VAULT_ABI, functionName: "submissionCount" },
      ],
      allowFailure: false,
    }),
    publicClient.getBalance({ address: vault }),
  ]);
  const programCount = Number(counts[0] as bigint);
  const submissionCount = Number(counts[1] as bigint);

  // One batched multicall for every program + submission on this vault.
  const calls: {
    address: Address;
    abi: typeof BOUNTY_VAULT_ABI;
    functionName: string;
    args?: readonly [bigint];
  }[] = [];
  for (let i = 0; i < programCount; i++) {
    calls.push({ address: vault, abi: BOUNTY_VAULT_ABI, functionName: "getProgram", args: [BigInt(i)] });
    calls.push({ address: vault, abi: BOUNTY_VAULT_ABI, functionName: "isLive", args: [BigInt(i)] });
  }
  for (let i = 0; i < submissionCount; i++) {
    calls.push({ address: vault, abi: BOUNTY_VAULT_ABI, functionName: "getSubmission", args: [BigInt(i)] });
  }
  const results =
    calls.length > 0
      ? ((await publicClient.multicall({
          contracts: calls,
          allowFailure: false,
        })) as unknown[])
      : [];

  const programs: ProgramView[] = [];
  for (let i = 0; i < programCount; i++) {
    const p = results[i * 2] as unknown as {
      project: Address;
      scopeCid: string;
      projectPubKey: string;
      tiers: bigint[];
      deadline: bigint;
      locked: bigint;
      paidOut: bigint;
      pendingCount: bigint;
      closed: boolean;
    };
    const live = results[i * 2 + 1] as unknown as boolean;
    programs.push({
      vault,
      programId: i,
      project: p.project,
      scopeCid: p.scopeCid,
      projectPubKey: p.projectPubKey,
      tiers: [...p.tiers],
      deadline: Number(p.deadline),
      locked: p.locked,
      paidOut: p.paidOut,
      pendingCount: Number(p.pendingCount),
      closed: p.closed,
      live,
      vaultBalance,
    });
  }

  const submissions: SubmissionView[] = [];
  for (let i = 0; i < submissionCount; i++) {
    const s = results[programCount * 2 + i] as unknown as {
      programId: bigint;
      hunter: Address;
      reportHash: string;
      ipfsCid: string;
      submittedAt: bigint;
      status: number;
      severity: number;
      reason: string;
      rationaleCid: string;
    };
    submissions.push({
      vault,
      submissionId: i,
      programId: Number(s.programId),
      hunter: s.hunter,
      reportHash: s.reportHash,
      ipfsCid: s.ipfsCid,
      submittedAt: Number(s.submittedAt),
      status: s.status,
      severity: s.severity,
      reason: s.reason,
      rationaleCid: s.rationaleCid,
    });
  }
  return { programs, submissions, programCount };
}

/** Discover every vault from the factory, then read all programs + submissions. */
export async function fetchAll(): Promise<{
  programs: ProgramView[];
  submissions: SubmissionView[];
  vaults: Address[];
  emptyVaults: Address[];
}> {
  const count = (await publicClient.readContract({
    address: FACTORY_ADDRESS,
    abi: BOUNTY_FACTORY_ABI,
    functionName: "vaultCount",
  })) as bigint;
  const vaultAddrs: Address[] =
    Number(count) > 0
      ? ((await publicClient.multicall({
          contracts: Array.from({ length: Number(count) }, (_, i) => ({
            address: FACTORY_ADDRESS,
            abi: BOUNTY_FACTORY_ABI,
            functionName: "vaults",
            args: [BigInt(i)],
          })),
          allowFailure: false,
        })) as unknown as Address[])
      : [];
  const vaults: Address[] = [...vaultAddrs];
  // Include any known vault the factory does not list (defensive; M1 vaults are all listed).
  for (const v of KNOWN_VAULTS) if (!vaults.includes(v)) vaults.push(v);

  const programs: ProgramView[] = [];
  const submissions: SubmissionView[] = [];
  const emptyVaults: Address[] = [];
  const results = await Promise.all(vaults.map((v) => readVaultPrograms(v)));
  for (let i = 0; i < results.length; i++) {
    programs.push(...results[i].programs);
    submissions.push(...results[i].submissions);
    if (results[i].programCount === 0) emptyVaults.push(vaults[i]);
  }
  // Newest first.
  programs.sort((a, b) => b.deadline - a.deadline);
  submissions.sort((a, b) => b.submittedAt - a.submittedAt);
  return { programs, submissions, vaults, emptyVaults };
}
