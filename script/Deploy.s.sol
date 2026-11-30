// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {BountyVaultFactory} from "../src/BountyVaultFactory.sol";
import {BountyVault} from "../src/BountyVault.sol";

/// @title Deploy BountyVault to Fuji testnet ONLY
/// @notice TESTNET ONLY — chainId 43113 (Fuji). NEVER run against mainnet
///   (43114) with this script. Deploys the factory, one vault, and creates
///   demo program #0 on it, funded with 1.5 AVAX.
///   Demo tiers: Critical 1.0 / High 0.5 / Medium 0.2 / Low 0.05 AVAX.
///   Env: PRIVATE_KEY (throwaway testnet key only, never a main wallet).
contract Deploy is Script {
    uint256 public constant FUJI_CHAIN_ID = 43113;

    function run() external {
        require(block.chainid == FUJI_CHAIN_ID, "TESTNET ONLY: Fuji 43113");
        uint256 deployerKey = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        console.log("Deployer:", deployer);
        console.log("Chain:", block.chainid);

        uint256[4] memory tiers = [uint256(1 ether), 0.5 ether, 0.2 ether, 0.05 ether];
        bytes memory pubkey = hex"0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";

        vm.startBroadcast(deployerKey);
        BountyVaultFactory factory = new BountyVaultFactory();
        console.log("Factory:", address(factory));
        address vaultAddr = factory.createVault();
        console.log("Vault:", vaultAddr);
        BountyVault vault = BountyVault(payable(vaultAddr));
        uint256 programId = vault.createProgram{value: 1.5 ether}(
            "QmDemoScopeBountyVaultFuji0123456789abcdef",
            tiers,
            block.timestamp + 30 days,
            pubkey
        );
        console.log("ProgramId:", programId);
        console.log("Live:", vault.isLive(programId));
        vm.stopBroadcast();
    }
}
