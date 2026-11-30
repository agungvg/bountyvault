// BountyVault — wagmi config. Fuji testnet ONLY (chain 43113).
// Injected wallet only (MetaMask / Core / Rabby): no WalletConnect project
// id is provisioned for this demo, and no seed or private key is ever asked
// for — the wallet signs, the app never sees a key.
"use client";

import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { FUJI_RPC, fujiChain } from "./chain";

export const fuji = fujiChain;

export const wagmiConfig = createConfig({
  chains: [fuji],
  transports: { [fuji.id]: http(FUJI_RPC) },
  connectors: [injected()],
  ssr: false,
});
