// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {BountyVault} from "./BountyVault.sol";

/// @title BountyVaultFactory — deploys one BountyVault per program
/// @notice Mirrors the Hats Finance registry pattern (a factory/registry
///   deploying vaults and tracking them), minus Hats' shared parameters,
///   fee setter, arbitrator and governance roles: this factory only
///   deploys and records vaults. One vault per program keeps each
///   program's escrow fully isolated.
///
///   Flow: project calls createVault() -> deploys a fresh BountyVault ->
///   project calls createProgram(...) on that vault (payable, funding the
///   pool). The two-step flow is deliberate: if the factory called
///   createProgram itself, the vault would record the factory — not the
///   project — as the program owner, and only the project may approve,
///   reject, extend or close. So the factory never creates programs.
contract BountyVaultFactory {
    address[] public vaults;
    mapping(address => bool) public isVault;

    event VaultCreated(address indexed vault, address indexed creator);

    /// @notice Deploy a fresh vault for one program. The caller then calls
    ///   createProgram on the returned vault address from their own wallet.
    function createVault() external returns (address vault) {
        vault = address(new BountyVault());
        vaults.push(vault);
        isVault[vault] = true;
        emit VaultCreated(vault, msg.sender);
    }

    function vaultCount() external view returns (uint256) {
        return vaults.length;
    }
}
