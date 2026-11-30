// BountyVault — report privacy helpers.
// Encryption: ECIES (secp256k1) via eciesjs (maintained, latest 0.5.x).
// NEVER hand-rolled crypto. The project's public key is a secp256k1 key
// (compressed 33-byte or uncompressed 65-byte, 0x hex).
// IPFS: the CID is computed locally from the ciphertext bytes with the
// standard UnixFS importer — a real content address. Pinning to a public
// node is attempted only when a route is configured (Pinata JWT env var,
// or a local Kubo RPC); when none is available the UI says so plainly
// instead of faking a pin.
import { encrypt, PrivateKey } from "eciesjs";
import { importer } from "ipfs-unixfs-importer";
import { MemoryBlockstore } from "blockstore-core/memory";

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error("public key hex has an odd length");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function isValidPubKey(hex: string): boolean {
  try {
    const b = hexToBytes(hex);
    return b.length === 33 || b.length === 65;
  } catch {
    return false;
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "0x";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/** Generate a fresh secp256k1 keypair for a project. The private key is
 *  shown ONCE to the project — only they can decrypt reports. */
export function generateKeypair(): { publicKey: string; privateKey: string } {
  const sk = new PrivateKey();
  return {
    publicKey: bytesToHex(sk.publicKey.toBytes()),
    privateKey: bytesToHex(sk.secret),
  };
}

/** ECIES-encrypt the plaintext report to the project's public key. */
export function encryptReport(pubKeyHex: string, plaintext: string): Uint8Array {
  const pub = hexToBytes(pubKeyHex);
  const encrypted = encrypt(pub, new TextEncoder().encode(plaintext));
  return new Uint8Array(encrypted);
}

/** Compute the real UnixFS CIDv0 of bytes (what `ipfs add` would return).
 *  Deterministic: same bytes → same CID, verifiable against any Kubo node. */
export async function computeCid(bytes: Uint8Array): Promise<string> {
  const blockstore = new MemoryBlockstore();
  let cid = "";
  for await (const entry of importer([{ content: bytes }], blockstore)) {
    cid = entry.cid.toString();
  }
  if (!cid) throw new Error("CID computation returned nothing");
  return cid;
}

export type PinResult =
  | { pinned: true; via: string; cid: string }
  | { pinned: false; via: string; cid: string };

/** Try to pin bytes to a public IPFS node. Honest result — never fakes a pin.
 *  Routes tried, in order:
 *   1. Pinata (only when NEXT_PUBLIC_PINATA_JWT is configured at build time)
 *   2. Local Kubo RPC on 127.0.0.1:5001 (works only when the user runs a
 *      local node; fails fast in a browser on Vercel and is caught)
 *  When nothing is configured/ reachable, returns pinned:false and the
 *  caller shows the locally-computed CID with a "not pinned yet" label
 *  plus a download button for the ciphertext. */
export async function tryPin(bytes: Uint8Array, cid: string): Promise<PinResult> {
  const jwt = process.env.NEXT_PUBLIC_PINATA_JWT;
  if (jwt) {
    try {
      const form = new FormData();
      form.append("file", new Blob([bytes as BlobPart]), "report.bin");
      const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
        method: "POST",
        headers: { Authorization: `Bearer ${jwt}` },
        body: form,
      });
      if (res.ok) {
        const j = (await res.json()) as { IpfsHash?: string };
        if (j.IpfsHash) return { pinned: true, via: "Pinata", cid: j.IpfsHash };
      }
    } catch {
      // fall through to the next route
    }
  }
  try {
    const form = new FormData();
    form.append("file", new Blob([bytes as BlobPart]), "report.bin");
    const res = await fetch("http://127.0.0.1:5001/api/v0/add?pin=true", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const j = (await res.json()) as { Hash?: string };
      if (j.Hash) return { pinned: true, via: "local Kubo", cid: j.Hash };
    }
  } catch {
    // no local node — expected on the deployed site
  }
  return {
    pinned: false,
    via: jwt ? "Pinata unreachable" : "no pinning route configured",
    cid,
  };
}
