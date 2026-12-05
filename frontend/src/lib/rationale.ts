// Severity rationale for approveReport: why the project chose this tier.
//
// The record is a small JSON object. Its CID goes on chain with the approval, so the
// reasoning behind the payout can't be rewritten after the hunter is paid.
//
// Two ways to get that CID:
//   - Nirium Audit Trail (only when NEXT_PUBLIC_NIRIUM_AUDIT_URL is set at build time):
//     the node pins the record to IPFS, no API key or JWT in the browser, and anyone can
//     check it at nirium.xyz/verify. "Private until fixed" anchors only the record's
//     sha-256; the project keeps the file and can show it later.
//   - Off (default): the CID is computed locally from the record bytes and pinned with the
//     existing tryPin() route, exactly like report ciphertexts.

import { computeCid, tryPin } from "./crypto";
import { SEVERITY_NAMES } from "./chain";

export const NIRIUM_AUDIT_URL = (process.env.NEXT_PUBLIC_NIRIUM_AUDIT_URL ?? "").replace(/\/+$/, "");
export const NIRIUM_ENABLED = NIRIUM_AUDIT_URL.length > 0;
export const NIRIUM_VERIFY = "https://nirium.xyz/verify?cid=";
export const RATIONALE_MAX = 2000;

export interface RationaleRecord {
  type: "bountyvault-severity-rationale-v1";
  chainId: number;
  vault: string;
  programId: number;
  submissionId: number;
  reportHash: string;
  severity: string;
  rationale: string;
}

export function buildRationale(input: {
  chainId: number;
  vault: string;
  programId: number;
  submissionId: number;
  reportHash: string;
  severity: number;
  rationale: string;
}): RationaleRecord {
  const text = input.rationale.trim();
  if (!text) throw new Error("Rationale is empty");
  if (text.length > RATIONALE_MAX) throw new Error(`Rationale is over ${RATIONALE_MAX} characters`);
  return {
    type: "bountyvault-severity-rationale-v1",
    chainId: input.chainId,
    vault: input.vault,
    programId: input.programId,
    submissionId: input.submissionId,
    reportHash: input.reportHash,
    severity: SEVERITY_NAMES[input.severity] ?? String(input.severity),
    rationale: text,
  };
}

/** The exact bytes that get hashed and, in the local route, pinned. */
export function rationaleBytes(record: RationaleRecord): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(record));
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface RationaleResult {
  cid: string;
  via: "nirium" | "nirium-hash-only" | "local";
  pinned: boolean;
  note: string;
  contentSha256: string;
}

/**
 * Gets the CID to pass to approveReport. Throws when Nirium is on and refuses, so the
 * approval is not sent with a CID nobody can resolve.
 */
export async function anchorRationale(
  record: RationaleRecord,
  { privateUntilFixed = false }: { privateUntilFixed?: boolean } = {},
): Promise<RationaleResult> {
  const bytes = rationaleBytes(record);
  const contentSha256 = await sha256Hex(bytes);

  if (NIRIUM_ENABLED) {
    const body = privateUntilFixed
      ? { hash: contentSha256, tag: "bountyvault-rationale" }
      : { record, tag: "bountyvault-rationale" };
    const res = await fetch(`${NIRIUM_AUDIT_URL}/api/audit/log`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => ({}))) as {
      cid?: string;
      content_sha256?: string;
      error?: string;
    };
    if (!res.ok || !j.cid) throw new Error(`Nirium did not anchor the rationale: ${j.error ?? res.status}`);
    // Same bytes, same hash: the node hashes JSON.stringify(record) of the body we sent.
    if (j.content_sha256 !== contentSha256) throw new Error("Nirium returned a different content hash");
    return {
      cid: j.cid,
      via: privateUntilFixed ? "nirium-hash-only" : "nirium",
      pinned: true,
      contentSha256,
      note: privateUntilFixed
        ? "Only the sha-256 is public. Keep the downloaded file: it is the record behind that hash."
        : "Pinned by Nirium Audit Trail.",
    };
  }

  const cid = await computeCid(bytes);
  const pin = await tryPin(bytes, cid);
  return {
    cid: pin.cid,
    via: "local",
    pinned: pin.pinned,
    contentSha256,
    note: pin.pinned ? `Pinned via ${pin.via}.` : `Not pinned (${pin.via}). Keep the downloaded file.`,
  };
}

export function rationaleLink(cid: string): string {
  return NIRIUM_ENABLED ? `${NIRIUM_VERIFY}${cid}` : `https://gateway.pinata.cloud/ipfs/${cid}`;
}

export function downloadRationale(record: RationaleRecord): void {
  const blob = new Blob([rationaleBytes(record) as BlobPart], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `bountyvault-rationale-${record.submissionId}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}
