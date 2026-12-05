"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  useAccount,
  useConnect,
  useDisconnect,
  useSwitchChain,
  useWriteContract,
  useWaitForTransactionReceipt,
} from "wagmi";
import { keccak256, parseEther, stringToHex, type Address } from "viem";
import {
  BOUNTY_VAULT_ABI,
  BOUNTY_FACTORY_ABI,
} from "@/lib/abi";
import {
  FACTORY_ADDRESS,
  SNOWTRACE,
  SEVERITY_NAMES,
  SEVERITY_COLORS,
  fetchAll,
  formatAvax,
  formatDate,
  deadlineLabel,
  shortAddr,
  publicClient,
  type ProgramView,
  type SubmissionView,
} from "@/lib/chain";
import {
  encryptReport,
  computeCid,
  tryPin,
  generateKeypair,
  isValidPubKey,
  bytesToHex,
} from "@/lib/crypto";
import { fuji } from "@/lib/wagmi";
import {
  NIRIUM_ENABLED,
  RATIONALE_MAX,
  anchorRationale,
  buildRationale,
  downloadRationale,
  rationaleLink,
} from "@/lib/rationale";

type View = "programs" | "create" | "review";

function SnowLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a
      className="mono small"
      href={`${SNOWTRACE}/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
    >
      {label ?? `${hash.slice(0, 10)}…${hash.slice(-6)}`} ↗
    </a>
  );
}

function TxStatus({ hash }: { hash: `0x${string}` | undefined }) {
  const { data: receipt, isLoading } = useWaitForTransactionReceipt({ hash });
  if (!hash) return null;
  return (
    <div className="notice good" style={{ marginTop: 12 }}>
      <p>
        Transaction: <SnowLink hash={hash} />
      </p>
      <p className="small muted">
        {isLoading
          ? "Waiting for confirmation on Fuji…"
          : receipt?.status === "success"
            ? `Confirmed in block ${receipt.blockNumber}. On-chain state updated — refresh the list to see it.`
            : "Transaction failed — check Snowtrace for the revert reason."}
      </p>
    </div>
  );
}

function ConnectButton() {
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  if (isConnected && address) {
    return (
      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {chainId !== 43113 && (
          <button className="btn btn-sm btn-mint" onClick={() => switchChain({ chainId: 43113 })}>
            Switch to Fuji
          </button>
        )}
        <span className="mono small" style={{ color: "var(--mint)" }}>
          {shortAddr(address)}
        </span>
        <button className="btn btn-sm btn-ghost" onClick={() => disconnect()}>
          Disconnect
        </button>
      </span>
    );
  }
  return (
    <span>
      <button
        className="btn btn-sm btn-primary"
        disabled={isPending}
        onClick={() => connect({ connector: connectors[0] })}
      >
        {isPending ? "Connecting…" : "Connect wallet"}
      </button>
      {error && (
        <span className="small" style={{ color: "var(--red)", marginInlineStart: 8 }}>
          No wallet found — install MetaMask or Core, then retry.
        </span>
      )}
    </span>
  );
}

function TierGrid({ tiers }: { tiers: bigint[] }) {
  return (
    <div className="tiers">
      {tiers.map((t, i) => (
        <div className="tier" key={i}>
          <div className="t-name">
            <span className="dot" style={{ background: SEVERITY_COLORS[i] }} />
            {SEVERITY_NAMES[i]}
          </div>
          <div className="t-value">
            {formatAvax(t)} <span>AVAX</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function ProgramCard({
  p,
  selected,
  onSelect,
}: {
  p: ProgramView;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <article className="card">
      <div className="card-head">
        <span className="vault-addr">{shortAddr(p.vault)}</span>
        {p.closed ? (
          <span className="pill pill-closed">Closed</span>
        ) : p.live ? (
          <span className="pill pill-live">
            <span className="dot" /> Live
          </span>
        ) : (
          <span className="pill pill-pending">
            <span className="dot" /> Funding
          </span>
        )}
      </div>
      <div>
        <div className="pool">
          <span className="amount num">{formatAvax(p.locked)}</span>
          <span className="unit">AVAX locked</span>
        </div>
        <div className="pool-note">
          {formatAvax(p.paidOut)} AVAX already paid to hunters ·{" "}
          {p.pendingCount} report{p.pendingCount === 1 ? "" : "s"} awaiting review
        </div>
      </div>
      <TierGrid tiers={p.tiers} />
      <dl className="kv">
        <dt>Deadline</dt>
        <dd>
          {formatDate(p.deadline)} · {deadlineLabel(p.deadline, p.closed)}
        </dd>
        <dt>Scope</dt>
        <dd className="mono">{shortAddr(p.scopeCid)}</dd>
        <dt>Project</dt>
        <dd className="mono">{shortAddr(p.project)}</dd>
        <dt>Vault</dt>
        <dd>
          <a href={`${SNOWTRACE}/address/${p.vault}`} target="_blank" rel="noreferrer">
            Snowtrace ↗
          </a>
        </dd>
      </dl>
      <div className="card-actions">
        <button
          className="btn btn-mint"
          onClick={onSelect}
          disabled={p.closed || !p.live}
        >
          {p.closed ? "Program closed" : p.live ? "Submit a report" : "Top up to go live"}
        </button>
        <button className="btn btn-ghost" onClick={onSelect}>
          {selected ? "Hide details" : "Details"}
        </button>
      </div>
    </article>
  );
}

function SubmitForm({ p, onDone }: { p: ProgramView; onDone: () => void }) {
  const { address, isConnected, chainId } = useAccount();
  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const [report, setReport] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [result, setResult] = useState<{
    reportHash: string;
    cid: string;
    pinned: boolean;
    pinVia: string;
    ciphertext: Uint8Array;
  } | null>(null);

  const reportHash = useMemo(
    () => (report ? keccak256(stringToHex(report)) : ""),
    [report],
  );
  const pubOk = isValidPubKey(p.projectPubKey);

  async function submit() {
    if (!report.trim() || !pubOk) return;
    setBusy(true);
    setResult(null);
    reset();
    try {
      setStep("Encrypting the report to the project's public key (ECIES)…");
      const ciphertext = encryptReport(p.projectPubKey, report);
      setStep("Computing the IPFS content address of the ciphertext…");
      const cid = await computeCid(ciphertext);
      setStep("Trying to pin the ciphertext to a public IPFS node…");
      const pin = await tryPin(ciphertext, cid);
      setStep("Sending the hash commit on-chain…");
      writeContract({
        address: p.vault,
        abi: BOUNTY_VAULT_ABI,
        functionName: "submitReport",
        args: [BigInt(p.programId), reportHash as `0x${string}`, cid],
      });
      setResult({
        reportHash,
        cid,
        pinned: pin.pinned,
        pinVia: pin.via,
        ciphertext,
      });
      setStep("");
      onDone();
    } catch (e) {
      setStep(`Failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  function downloadCiphertext() {
    if (!result) return;
    const blob = new Blob([result.ciphertext as BlobPart], {
      type: "application/octet-stream",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bountyvault-report-${result.cid}.bin`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="form" style={{ marginTop: 20 }}>
      <h3>Submit a report — program #{p.programId}</h3>
      <p className="small muted" style={{ margin: 0 }}>
        Only the project can read your report: it is encrypted to their public
        key before it leaves your browser. The chain stores only the hash, the
        IPFS CID and the timestamp — that timestamp is your first-submission
        proof. The finding itself never touches the chain.
      </p>
      {!pubOk && (
        <div className="notice bad">
          This program's stored public key is not a valid secp256k1 key, so the
          report cannot be encrypted to it. Submission is disabled for this
          program.
        </div>
      )}
      <div className="field">
        <label htmlFor="report">Report (title, impact, steps to reproduce, PoC)</label>
        <textarea
          id="report"
          className="textarea"
          value={report}
          onChange={(e) => setReport(e.target.value)}
          placeholder={"Title: ...\n\nImpact: ...\n\nSteps:\n1. ...\n\nPoC:\n..."}
        />
        {reportHash && (
          <p className="hint mono">
            keccak256(report) = {reportHash.slice(0, 18)}…{reportHash.slice(-8)}
          </p>
        )}
      </div>
      <div>
        <button
          className="btn btn-primary"
          disabled={!isConnected || chainId !== 43113 || !report.trim() || !pubOk || busy || isPending}
          onClick={submit}
        >
          {busy || isPending ? "Working…" : "Encrypt & commit report"}
        </button>
        {!isConnected && (
          <p className="hint">Connect a wallet to submit — browsing works without one.</p>
        )}
        {isConnected && chainId !== 43113 && (
          <p className="hint">Switch your wallet to Avalanche Fuji (43113) to submit.</p>
        )}
      </div>
      {step && <div className="notice">{step}</div>}
      {error && (
        <div className="notice bad">
          Transaction was not sent: {error.message.slice(0, 220)}
        </div>
      )}
      {result && (
        <div className="notice good">
          <p>
            <strong>Report committed.</strong> Hash and CID are on-chain (see the
            transaction below); the project can now decrypt and review it.
          </p>
          <p className="mono small">hash: {result.reportHash}</p>
          <p className="mono small">IPFS CID: {result.cid}</p>
          <p className="small">
            {result.pinned
              ? `Pinned to a public IPFS node via ${result.pinVia}.`
              : `Not pinned to a public node (${result.pinVia}). The CID above is the real content address — keep the ciphertext file safe and pin it yourself, or share it with the project directly.`}
          </p>
          <button className="btn btn-sm btn-ghost" onClick={downloadCiphertext}>
            Download encrypted report
          </button>
        </div>
      )}
      <TxStatus hash={hash} />
      {address && (
        <p className="small muted" style={{ margin: 0 }}>
          Submitting as <span className="mono">{shortAddr(address)}</span>
        </p>
      )}
    </div>
  );
}

function ReviewQueue({
  programs,
  submissions,
  address,
  onDone,
}: {
  programs: ProgramView[];
  submissions: SubmissionView[];
  address: Address;
  onDone: () => void;
}) {
  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const [sev, setSev] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<Record<string, string>>({});
  const [rationale, setRationale] = useState<Record<string, string>>({});
  const [keepPrivate, setKeepPrivate] = useState<Record<string, boolean>>({});
  const [anchoring, setAnchoring] = useState<string | null>(null);
  const [anchorNote, setAnchorNote] = useState<{ ok: boolean; text: string; cid?: string } | null>(null);

  const mine = programs.filter((p) => p.project.toLowerCase() === address.toLowerCase());
  const pending = submissions.filter(
    (s) =>
      s.status === 0 &&
      mine.some((p) => p.vault === s.vault && p.programId === s.programId),
  );

  if (mine.length === 0) {
    return (
      <div className="empty">
        <p>No programs belong to this wallet yet.</p>
        <p className="small">Create a program first — its review queue will appear here.</p>
      </div>
    );
  }
  if (pending.length === 0) {
    return (
      <div className="empty">
        <p>No reports awaiting review.</p>
        <p className="small">
          {mine.length} of your program{mine.length === 1 ? "" : "s"} live on Fuji, with nothing
          pending right now.
        </p>
      </div>
    );
  }

  return (
    <div className="subs">
      {pending.map((s) => {
        const key = `${s.vault}-${s.submissionId}`;
        const prog = mine.find((p) => p.vault === s.vault && p.programId === s.programId);
        const chosenSev = sev[key] ?? 0;
        return (
          <div className="sub" key={key}>
            <div className="sub-top">
              <strong>
                Submission #{s.submissionId} · program #{s.programId}
              </strong>
              <span className="pill pill-pending">
                <span className="dot" /> Pending review
              </span>
            </div>
            <div className="sub-meta">
              <span>
                Hunter: <span className="mono">{shortAddr(s.hunter)}</span> · submitted{" "}
                {new Date(s.submittedAt * 1000).toLocaleString("en-GB")}
              </span>
              <span className="mono">hash: {s.reportHash.slice(0, 18)}…{s.reportHash.slice(-8)}</span>
              <span className="mono">IPFS CID: {s.ipfsCid}</span>
              {prog && (
                <span>
                  Payout if approved:{" "}
                  <strong style={{ color: SEVERITY_COLORS[chosenSev] }}>
                    {formatAvax(prog.tiers[chosenSev])} AVAX ({SEVERITY_NAMES[chosenSev]})
                  </strong>{" "}
                  · pool left: {formatAvax(prog.locked)} AVAX
                </span>
              )}
            </div>
            <div className="sub-actions">
              <select
                className="select"
                value={chosenSev}
                onChange={(e) => setSev({ ...sev, [key]: Number(e.target.value) })}
                aria-label="Severity"
              >
                {SEVERITY_NAMES.map((n, i) => (
                  <option key={n} value={i}>
                    {n}
                  </option>
                ))}
              </select>
              <button
                className="btn btn-mint btn-sm"
                disabled={isPending || anchoring !== null}
                onClick={async () => {
                  reset();
                  setAnchorNote(null);
                  let rationaleCid = "";
                  const text = (rationale[key] ?? "").trim();
                  if (text) {
                    setAnchoring(key);
                    try {
                      const record = buildRationale({
                        chainId: fuji.id,
                        vault: s.vault,
                        programId: s.programId,
                        submissionId: s.submissionId,
                        reportHash: s.reportHash,
                        severity: chosenSev,
                        rationale: text,
                      });
                      const privateUntilFixed = NIRIUM_ENABLED && Boolean(keepPrivate[key]);
                      const r = await anchorRationale(record, { privateUntilFixed });
                      if (privateUntilFixed || !r.pinned) downloadRationale(record);
                      rationaleCid = r.cid;
                      setAnchorNote({ ok: true, text: r.note, cid: r.cid });
                    } catch (e) {
                      setAnchorNote({ ok: false, text: (e as Error).message });
                      setAnchoring(null);
                      return; // never approve with a rationale CID that failed
                    }
                    setAnchoring(null);
                  }
                  writeContract({
                    address: s.vault,
                    abi: BOUNTY_VAULT_ABI,
                    functionName: "approveReport",
                    args: [BigInt(s.submissionId), chosenSev, rationaleCid],
                  });
                  onDone();
                }}
              >
                {anchoring === key ? "Anchoring rationale…" : "Approve & pay"}
              </button>
              <input
                className="input"
                placeholder="Reject reason (e.g. out-of-scope)"
                value={reason[key] ?? ""}
                onChange={(e) => setReason({ ...reason, [key]: e.target.value })}
              />
              <button
                className="btn btn-ghost btn-sm"
                disabled={isPending || !(reason[key] ?? "").trim()}
                onClick={() => {
                  reset();
                  writeContract({
                    address: s.vault,
                    abi: BOUNTY_VAULT_ABI,
                    functionName: "rejectReport",
                    args: [BigInt(s.submissionId), (reason[key] ?? "").trim()],
                  });
                  onDone();
                }}
              >
                Reject
              </button>
            </div>
            <div className="sub-actions" style={{ marginTop: 8 }}>
              <textarea
                className="input"
                rows={2}
                maxLength={RATIONALE_MAX}
                placeholder="Severity rationale (optional): impact, why this tier, scope item"
                aria-label="Severity rationale"
                value={rationale[key] ?? ""}
                onChange={(e) => setRationale({ ...rationale, [key]: e.target.value })}
              />
              {NIRIUM_ENABLED && (
                <label className="small">
                  <input
                    type="checkbox"
                    checked={Boolean(keepPrivate[key])}
                    onChange={(e) => setKeepPrivate({ ...keepPrivate, [key]: e.target.checked })}
                  />{" "}
                  Private until fixed (only the hash is public)
                </label>
              )}
            </div>
          </div>
        );
      })}
      {anchorNote && (
        <div className={`notice ${anchorNote.ok ? "good" : "bad"}`}>
          {anchorNote.ok ? "Rationale CID ready. " : "Approval not sent. "}
          {anchorNote.text}
          {anchorNote.cid && (
            <>
              {" "}
              <a className="mono small" href={rationaleLink(anchorNote.cid)} target="_blank" rel="noreferrer">
                {anchorNote.cid} ↗
              </a>
            </>
          )}
        </div>
      )}
      {error && (
        <div className="notice bad">
          Transaction was not sent: {error.message.slice(0, 220)}
        </div>
      )}
      <TxStatus hash={hash} />
    </div>
  );
}

function CreateForm({ onDone, onGoPrograms }: { onDone: () => void; onGoPrograms: () => void }) {
  const { address, isConnected, chainId } = useAccount();
  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const [scopeCid, setScopeCid] = useState("QmDemoScopeBountyVaultFuji0123456789abcdef");
  const [tiers, setTiers] = useState(["1", "0.5", "0.2", "0.05"]);
  const [days, setDays] = useState("30");
  const [fund, setFund] = useState("1.5");
  const [pubkey, setPubkey] = useState("");
  const [privkey, setPrivkey] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [newVault, setNewVault] = useState<Address | null>(null);

  async function findMyVault() {
    try {
      const count = (await publicClient.readContract({
        address: FACTORY_ADDRESS,
        abi: BOUNTY_FACTORY_ABI,
        functionName: "vaultCount",
      })) as bigint;
      if (count === BigInt(0)) return;
      const v = (await publicClient.readContract({
        address: FACTORY_ADDRESS,
        abi: BOUNTY_FACTORY_ABI,
        functionName: "vaults",
        args: [count - BigInt(1)],
      })) as Address;
      setNewVault(v);
      onDone();
    } catch (e) {
      setStep(`Could not read the factory: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const tiersOk =
    tiers.every((t) => t !== "" && Number(t) > 0) &&
    Number(tiers[0]) >= Number(tiers[1]) &&
    Number(tiers[1]) >= Number(tiers[2]) &&
    Number(tiers[2]) >= Number(tiers[3]);
  const fundOk = fund !== "" && Number(fund) >= Number(tiers[0] || "0");
  const pubOk = isValidPubKey(pubkey);

  async function create() {
    if (!isConnected || !tiersOk || !fundOk || !pubOk) return;
    setBusy(true);
    setNewVault(null);
    reset();
    try {
      setStep("Step 1 of 2 — deploying a fresh vault from the factory…");
      writeContract({
        address: FACTORY_ADDRESS,
        abi: BOUNTY_FACTORY_ABI,
        functionName: "createVault",
      });
      setStep(
        "Vault transaction sent. After it confirms, refresh the list — your vault will appear, then create the program on it from the program detail view.",
      );
    } catch (e) {
      setStep(`Failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // NOTE: createProgram needs the new vault address, which is only known
  // after the createVault tx confirms. The app therefore splits creation
  // into two wallet steps: deploy vault, then fund + create the program
  // from the vault's own detail view (see ProgramDetail below).
  return (
    <div className="form">
      <div className="notice">
        <p>
          Creating a program is two on-chain steps: <strong>1)</strong> deploy a
          fresh vault from the factory, <strong>2)</strong> create + fund the
          program on that vault. The program goes live once funded to at least
          the Critical tier.
        </p>
      </div>
      <div className="field">
        <label htmlFor="scope">Scope (IPFS CID of the scope document)</label>
        <input
          id="scope"
          className="input mono"
          value={scopeCid}
          onChange={(e) => setScopeCid(e.target.value)}
        />
        <p className="hint">
          The scope text itself (repos, URLs, out-of-scope list) lives on IPFS;
          the chain stores only its CID.
        </p>
      </div>
      <div className="field">
        <label>Fixed payouts (AVAX) — Critical ≥ High ≥ Medium ≥ Low</label>
        <div className="field-row">
          {tiers.map((t, i) => (
            <input
              key={i}
              className="input num"
              value={t}
              aria-label={SEVERITY_NAMES[i]}
              onChange={(e) => {
                const next = [...tiers];
                next[i] = e.target.value;
                setTiers(next);
              }}
            />
          ))}
        </div>
        {!tiersOk && (
          <p className="hint" style={{ color: "var(--red)" }}>
            Tiers must all be above 0 and non-increasing.
          </p>
        )}
      </div>
      <div className="field-row-2">
        <div className="field">
          <label htmlFor="days">Deadline (days from now)</label>
          <input
            id="days"
            className="input num"
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="fund">Fund the pool now (AVAX)</label>
          <input
            id="fund"
            className="input num"
            value={fund}
            onChange={(e) => setFund(e.target.value)}
          />
          {!fundOk && (
            <p className="hint" style={{ color: "var(--red)" }}>
              Fund at least the Critical tier, or the program will not go live.
            </p>
          )}
        </div>
      </div>
      <div className="field">
        <label htmlFor="pubkey">Project encryption public key (secp256k1, 0x hex)</label>
        <input
          id="pubkey"
          className="input mono"
          value={pubkey}
          placeholder="0x02… (33 bytes compressed) or 0x04… (65 bytes)"
          onChange={(e) => setPubkey(e.target.value.trim())}
        />
        <p className="hint">
          Hunters encrypt reports to this key — only the holder of the matching
          private key can read them.{" "}
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              const kp = generateKeypair();
              setPubkey(kp.publicKey);
              setPrivkey(kp.privateKey);
            }}
          >
            Generate a keypair
          </button>
        </p>
        {privkey && (
          <div className="notice warn" style={{ marginTop: 10 }}>
            <p>
              <strong>Save this private key now — it is shown once.</strong>{" "}
              Without it you cannot decrypt any report submitted to this program.
            </p>
            <p className="mono small">{privkey}</p>
          </div>
        )}
      </div>
      <div>
        <button
          className="btn btn-primary"
          disabled={!isConnected || chainId !== 43113 || !tiersOk || !fundOk || !pubOk || busy || isPending}
          onClick={create}
        >
          {busy || isPending ? "Sending…" : "Deploy my vault"}
        </button>
        {!isConnected && <p className="hint">Connect a wallet to create a program.</p>}
      </div>
      {step && <div className="notice">{step}</div>}
      {newVault && (
        <div className="notice good">
          <p>
            Your vault is live: <span className="mono">{newVault}</span> —{" "}
            <a href={`${SNOWTRACE}/address/${newVault}`} target="_blank" rel="noreferrer">
              Snowtrace ↗
            </a>
          </p>
          <p className="small">
            Step 2: go back to Programs, open this vault below, and create + fund
            the program on it.
          </p>
          <button className="btn btn-sm btn-mint" onClick={onGoPrograms}>
            Go to Programs
          </button>
        </div>
      )}
      {!newVault && hash && (
        <button className="btn btn-ghost btn-sm" onClick={findMyVault}>
          Find my new vault
        </button>
      )}
      {error && (
        <div className="notice bad">
          Transaction was not sent: {error.message.slice(0, 220)}
        </div>
      )}
      <TxStatus hash={hash} />
      {address && (
        <p className="small muted" style={{ margin: 0 }}>
          Creating as <span className="mono">{shortAddr(address)}</span>. After the
          vault deploys, use “Find my new vault” above, then create and fund the
          program from its card on the Programs tab (step 2).
        </p>
      )}
    </div>
  );
}

/** Step 2 of creation: create + fund a program on an empty vault. */
function CreateProgramOnVault({ vault, onDone }: { vault: Address; onDone: () => void }) {
  const { isConnected, chainId } = useAccount();
  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const [scopeCid, setScopeCid] = useState("QmDemoScopeBountyVaultFuji0123456789abcdef");
  const [tiers, setTiers] = useState(["1", "0.5", "0.2", "0.05"]);
  const [days, setDays] = useState("30");
  const [fund, setFund] = useState("1.5");
  const [pubkey, setPubkey] = useState("");
  const [privkey, setPrivkey] = useState("");

  const tiersOk =
    tiers.every((t) => t !== "" && Number(t) > 0) &&
    Number(tiers[0]) >= Number(tiers[1]) &&
    Number(tiers[1]) >= Number(tiers[2]) &&
    Number(tiers[2]) >= Number(tiers[3]);
  const fundOk = fund !== "" && Number(fund) >= Number(tiers[0] || "0");
  const pubOk = isValidPubKey(pubkey);

  return (
    <div className="card">
      <div className="card-head">
        <span className="vault-addr">{shortAddr(vault)}</span>
        <span className="pill pill-pending">
          <span className="dot" /> Empty vault
        </span>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        This vault has no program yet. Create one — it goes live once funded to
        at least the Critical tier.
      </p>
      <div className="field">
        <label htmlFor={`scope-${vault}`}>Scope (IPFS CID)</label>
        <input
          id={`scope-${vault}`}
          className="input mono"
          value={scopeCid}
          onChange={(e) => setScopeCid(e.target.value)}
        />
      </div>
      <div className="field">
        <label>Fixed payouts (AVAX) — Critical ≥ High ≥ Medium ≥ Low</label>
        <div className="field-row">
          {tiers.map((t, i) => (
            <input
              key={i}
              className="input num"
              value={t}
              aria-label={SEVERITY_NAMES[i]}
              onChange={(e) => {
                const next = [...tiers];
                next[i] = e.target.value;
                setTiers(next);
              }}
            />
          ))}
        </div>
      </div>
      <div className="field-row-2">
        <div className="field">
          <label>Deadline (days from now)</label>
          <input className="input num" value={days} onChange={(e) => setDays(e.target.value)} />
        </div>
        <div className="field">
          <label>Fund the pool now (AVAX)</label>
          <input className="input num" value={fund} onChange={(e) => setFund(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Project encryption public key (secp256k1, 0x hex)</label>
        <input
          className="input mono"
          value={pubkey}
          placeholder="0x02… or 0x04…"
          onChange={(e) => setPubkey(e.target.value.trim())}
        />
        <p className="hint">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              const kp = generateKeypair();
              setPubkey(kp.publicKey);
              setPrivkey(kp.privateKey);
            }}
          >
            Generate a keypair
          </button>
        </p>
        {privkey && (
          <div className="notice warn" style={{ marginTop: 10 }}>
            <p>
              <strong>Save this private key now — it is shown once.</strong> Without
              it you cannot decrypt reports.
            </p>
            <p className="mono small">{privkey}</p>
          </div>
        )}
      </div>
      {!tiersOk && (
        <p className="hint" style={{ color: "var(--red)" }}>
          Tiers must all be above 0 and non-increasing.
        </p>
      )}
      {!fundOk && (
        <p className="hint" style={{ color: "var(--red)" }}>
          Fund at least the Critical tier, or the program will not go live.
        </p>
      )}
      <div>
        <button
          className="btn btn-primary"
          disabled={!isConnected || chainId !== 43113 || !tiersOk || !fundOk || !pubOk || isPending}
          onClick={() => {
            reset();
            writeContract({
              address: vault,
              abi: BOUNTY_VAULT_ABI,
              functionName: "createProgram",
              args: [
                scopeCid,
                [
                  parseEther(tiers[0]),
                  parseEther(tiers[1]),
                  parseEther(tiers[2]),
                  parseEther(tiers[3]),
                ] as unknown as readonly [bigint, bigint, bigint, bigint],
                BigInt(Math.floor(Date.now() / 1000) + Number(days) * 86400),
                pubkey as `0x${string}`,
              ],
              value: parseEther(fund),
            });
            onDone();
          }}
        >
          {isPending ? "Sending…" : "Create & fund program"}
        </button>
      </div>
      {error && (
        <div className="notice bad">
          Transaction was not sent: {error.message.slice(0, 220)}
        </div>
      )}
      <TxStatus hash={hash} />
    </div>
  );
}

function ProgramDetail({
  p,
  submissions,
  onDone,
}: {
  p: ProgramView;
  submissions: SubmissionView[];
  onDone: () => void;
}) {
  const { address, isConnected, chainId } = useAccount();
  const { writeContract, data: hash, isPending, error, reset } = useWriteContract();
  const [fundAmount, setFundAmount] = useState("1.5");
  const isProject = !!address && p.project.toLowerCase() === address.toLowerCase();
  const subs = submissions.filter((s) => s.vault === p.vault && s.programId === p.programId);

  return (
    <div className="detail">
      <h3>
        Program #{p.programId} — vault {shortAddr(p.vault)}
      </h3>
      <p className="small muted" style={{ marginTop: 0 }}>
        Project <span className="mono">{p.project}</span> · scope CID{" "}
        <span className="mono">{p.scopeCid}</span> · deadline {formatDate(p.deadline)} (
        {deadlineLabel(p.deadline, p.closed)})
      </p>
      <TierGrid tiers={p.tiers} />
      <div style={{ marginTop: 16, display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input
          className="input num"
          style={{ width: 160 }}
          value={fundAmount}
          onChange={(e) => setFundAmount(e.target.value)}
          aria-label="Top-up amount in AVAX"
        />
        <button
          className="btn btn-ghost btn-sm"
          disabled={!isConnected || chainId !== 43113 || !fundAmount || Number(fundAmount) <= 0 || isPending}
          onClick={() => {
            reset();
            writeContract({
              address: p.vault,
              abi: BOUNTY_VAULT_ABI,
              functionName: "fundProgram",
              args: [BigInt(p.programId)],
              value: parseEther(fundAmount),
            });
            onDone();
          }}
        >
          Top up pool (AVAX)
        </button>
        {isProject && !p.closed && (
          <button
            className="btn btn-ghost btn-sm"
            disabled={isPending}
            onClick={() => {
              reset();
              writeContract({
                address: p.vault,
                abi: BOUNTY_VAULT_ABI,
                functionName: "extendDeadline",
                args: [BigInt(p.programId), BigInt(Math.floor(Date.now() / 1000) + 7 * 86400)],
              });
              onDone();
            }}
          >
            Extend deadline +7 days
          </button>
        )}
      </div>
      {error && (
        <div className="notice bad" style={{ marginTop: 12 }}>
          Transaction was not sent: {error.message.slice(0, 220)}
        </div>
      )}
      <TxStatus hash={hash} />

      {!p.closed && p.live && <SubmitForm p={p} onDone={onDone} />}

      <h3 style={{ marginTop: 32 }}>Submissions ({subs.length})</h3>
      {subs.length === 0 ? (
        <p className="small muted">No reports submitted to this program yet.</p>
      ) : (
        <div className="subs" style={{ marginTop: 12 }}>
          {subs.map((s) => (
            <div className="sub" key={`${s.vault}-${s.submissionId}`}>
              <div className="sub-top">
                <strong>#{s.submissionId}</strong>
                {s.status === 0 && (
                  <span className="pill pill-pending">
                    <span className="dot" /> Pending review
                  </span>
                )}
                {s.status === 1 && (
                  <span className="pill pill-paid">
                    Paid · {SEVERITY_NAMES[s.severity]} · {formatAvax(
                      p.tiers[s.severity] ?? BigInt(0),
                    )} AVAX
                  </span>
                )}
                {s.status === 2 && <span className="pill pill-rejected">Rejected</span>}
              </div>
              <div className="sub-meta">
                <span>
                  Hunter <span className="mono">{shortAddr(s.hunter)}</span> ·{" "}
                  {new Date(s.submittedAt * 1000).toLocaleString("en-GB")}
                </span>
                <span className="mono">hash: {s.reportHash.slice(0, 18)}…{s.reportHash.slice(-8)}</span>
                <span className="mono">IPFS CID: {s.ipfsCid}</span>
                {s.status === 2 && s.reason && <span>Reason: {s.reason}</span>}
                {s.status === 1 && s.rationaleCid && (
                  <span>
                    Severity rationale:{" "}
                    <a className="mono" href={rationaleLink(s.rationaleCid)} target="_blank" rel="noreferrer">
                      {s.rationaleCid} ↗
                    </a>
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {isProject && (
        <>
          <h3 style={{ marginTop: 32 }}>Review queue — your program</h3>
          <div style={{ marginTop: 12 }}>
            <ReviewQueue
              programs={[p]}
              submissions={subs}
              address={address as Address}
              onDone={onDone}
            />
          </div>
        </>
      )}
    </div>
  );
}

export default function Home() {
  const [view, setView] = useState<View>("programs");
  const [programs, setPrograms] = useState<ProgramView[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionView[]>([]);
  const [vaults, setVaults] = useState<Address[]>([]);
  const [emptyVaults, setEmptyVaults] = useState<Address[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [selected, setSelected] = useState<{ vault: Address; programId: number } | null>(null);
  const { address } = useAccount();

  const refresh = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const d = await fetchAll();
      setPrograms(d.programs);
      setSubmissions(d.submissions);
      setVaults(d.vaults);
      setEmptyVaults(d.emptyVaults);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const totalLocked = useMemo(
    () => programs.reduce((a, p) => a + p.locked, BigInt(0)),
    [programs],
  );
  const totalPaid = useMemo(
    () => programs.reduce((a, p) => a + p.paidOut, BigInt(0)),
    [programs],
  );
  const liveCount = programs.filter((p) => p.live).length;
  const pendingTotal = programs.reduce((a, p) => a + p.pendingCount, 0);

  const selectedProgram = selected
    ? programs.find((p) => p.vault === selected.vault && p.programId === selected.programId)
    : undefined;

  return (
    <>
      <header className="nav">
        <div className="nav-inner">
          <button className="wordmark" onClick={() => setView("programs")}>
            <span className="vault-mark">B</span> BountyVault
          </button>
          <nav className="nav-links" aria-label="Main">
            <button
              className={view === "programs" ? "active" : ""}
              onClick={() => setView("programs")}
            >
              Programs
            </button>
            <button
              className={view === "create" ? "active" : ""}
              onClick={() => setView("create")}
            >
              Create program
            </button>
            <button
              className={view === "review" ? "active" : ""}
              onClick={() => setView("review")}
            >
              Review queue
            </button>
          </nav>
          <div className="nav-right">
            <span className="net-pill">Fuji · 43113</span>
            <ConnectButton />
          </div>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="wrap">
            <h1>The money is locked before you hunt.</h1>
            <p className="lede">
              Avalanche projects lock real AVAX in a vault. Hunters submit
              hash-committed, encrypted reports. The contract pays on
              verification — no platform in the middle, no promise on a website.
            </p>
            <div className="hero-actions">
              <button className="btn btn-primary" onClick={() => setView("programs")}>
                Browse live programs
              </button>
              <button className="btn btn-ghost" onClick={() => setView("create")}>
                Lock a bounty
              </button>
            </div>
            <div className="stats">
              <div className="stat">
                <div className="value num">
                  {loading && programs.length === 0 ? (
                    "…"
                  ) : (
                    <>
                      {formatAvax(totalLocked)} <span className="unit">AVAX</span>
                    </>
                  )}
                </div>
                <div className="label">Locked in vaults right now (live on Fuji)</div>
              </div>
              <div className="stat">
                <div className="value num">
                  {loading && programs.length === 0 ? "…" : liveCount}
                </div>
                <div className="label">Live programs</div>
              </div>
              <div className="stat">
                <div className="value num">
                  {loading && programs.length === 0 ? (
                    "…"
                  ) : (
                    <>
                      {formatAvax(totalPaid)} <span className="unit">AVAX</span>
                    </>
                  )}
                </div>
                <div className="label">Paid out to hunters</div>
              </div>
              <div className="stat">
                <div className="value num">
                  {loading && programs.length === 0 ? "…" : pendingTotal}
                </div>
                <div className="label">Reports awaiting review</div>
              </div>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <h2>How it works</h2>
            <p className="sub">
              Three steps, all of them on-chain. Every step is a public event —
              lock, submit, approve, reject, pay, refund.
            </p>
            <div className="steps">
              <div className="step">
                <span className="n">01</span>
                <h3>Lock the bounty</h3>
                <p>
                  The project deploys a vault, sets fixed payouts per severity,
                  and locks the pool in AVAX. The balance is public at all times.
                </p>
              </div>
              <div className="step">
                <span className="n">02</span>
                <h3>Submit the finding</h3>
                <p>
                  The hunter encrypts the report to the project&apos;s key and
                  commits its hash on-chain. The timestamp proves who submitted
                  first.
                </p>
              </div>
              <div className="step">
                <span className="n">03</span>
                <h3>Get paid by the contract</h3>
                <p>
                  The project verifies and approves — the contract transfers the
                  fixed tier payout immediately. No claim step, no middleman.
                </p>
              </div>
            </div>
          </div>
        </section>

        {view === "programs" && (
          <section className="section">
            <div className="wrap">
              <h2>Programs on Fuji</h2>
              <p className="sub">
                Read live from the factory contract{" "}
                <span className="mono">{shortAddr(FACTORY_ADDRESS)}</span>. Browsing
                needs no wallet — connect one only to submit or review.{" "}
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={refresh}
                  disabled={loading}
                  style={{ marginInlineStart: 8 }}
                >
                  {loading ? "Reading…" : "Refresh"}
                </button>
              </p>
              {err && (
                <div className="notice bad" style={{ marginBottom: 16 }}>
                  Could not read Fuji: {err.slice(0, 200)}
                </div>
              )}
              {loading && programs.length === 0 ? (
                <div className="empty">
                  <p>Reading vaults from Fuji…</p>
                </div>
              ) : programs.length === 0 ? (
                <div className="empty">
                  <p>No programs found on Fuji yet.</p>
                  <button className="btn btn-primary" onClick={() => setView("create")}>
                    Create the first program
                  </button>
                </div>
              ) : (
                <div className="programs">
                  {programs.map((p) => (
                    <ProgramCard
                      key={`${p.vault}-${p.programId}`}
                      p={p}
                      selected={
                        !!selected &&
                        selected.vault === p.vault &&
                        selected.programId === p.programId
                      }
                      onSelect={() =>
                        setSelected(
                          selected?.vault === p.vault && selected?.programId === p.programId
                            ? null
                            : { vault: p.vault, programId: p.programId },
                        )
                      }
                    />
                  ))}
                </div>
              )}
              {selectedProgram && (
                <ProgramDetail
                  p={selectedProgram}
                  submissions={submissions}
                  onDone={() => setTimeout(refresh, 3000)}
                />
              )}
              {emptyVaults.length > 0 && (
                <>
                  <h2 style={{ marginTop: 48 }}>Empty vaults</h2>
                  <p className="sub">
                    Vaults deployed from the factory with no program yet — create
                    and fund a program on one of them.
                  </p>
                  <div className="programs">
                    {emptyVaults.map((v) => (
                      <CreateProgramOnVault
                        key={v}
                        vault={v}
                        onDone={() => setTimeout(refresh, 3000)}
                      />
                    ))}
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {view === "create" && (
          <section className="section">
            <div className="wrap">
              <h2>Create a program</h2>
              <p className="sub">
                Deploy a vault, set the payouts, lock the pool. The program goes
                live once funded to at least the Critical tier.
              </p>
              <CreateForm
                onDone={() => setTimeout(refresh, 3000)}
                onGoPrograms={() => setView("programs")}
              />
            </div>
          </section>
        )}

        {view === "review" && (
          <section className="section">
            <div className="wrap">
              <h2>Review queue</h2>
              <p className="sub">
                Reports waiting on your decision. Approving pays the hunter
                immediately from the locked pool; rejecting keeps the funds in the
                vault and records your reason on-chain.
              </p>
              {!address ? (
                <div className="empty">
                  <p>Connect the project wallet to see its review queue.</p>
                </div>
              ) : (
                <ReviewQueue
                  programs={programs}
                  submissions={submissions}
                  address={address}
                  onDone={() => setTimeout(refresh, 3000)}
                />
              )}
            </div>
          </section>
        )}
      </main>

      <footer className="footer">
        <div className="wrap">
          <div className="cols">
            <div>
              <h4>BountyVault — Fuji testnet</h4>
              <p>
                An on-chain bug bounty escrow for Avalanche C-Chain. This demo runs
                on Fuji testnet only; nothing here touches mainnet or real money.
              </p>
              <p>
                Factory{" "}
                <a href={`${SNOWTRACE}/address/${FACTORY_ADDRESS}`} target="_blank" rel="noreferrer">
                  {shortAddr(FACTORY_ADDRESS)} ↗
                </a>
              </p>
            </div>
            <div>
              <h4>Honest limits (v1)</h4>
              <p>
                The project owner is the judge — the escrow is trustless, the
                verdict is not. The mitigation is transparency: every submission,
                decision and payout is a public on-chain event.
              </p>
            </div>
            <div>
              <h4>Built by a hunter</h4>
              <p>
                Built for Team1 Mini Grants by an active bug hunter (HackerOne,
                HackenProof, Immunefi, Cantina, YesWeHack) who has lived the
                escrow problem from the hunter side.
              </p>
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}
