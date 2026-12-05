// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {BountyVault} from "../src/BountyVault.sol";

/// @notice Handler driving random vault actions for the invariant test.
contract VaultHandler is Test {
    BountyVault public vault;
    address public project = address(0x1001);
    address public hunterA = address(0x2002);
    address public hunterB = address(0x3003);

    uint256[4] public tiers = [uint256(1 ether), 0.5 ether, 0.2 ether, 0.05 ether];
    mapping(uint256 => uint256) public deposited; // programId => total funded
    mapping(uint256 => uint256) public paid; // programId => total paid out
    uint256[] public programIds;
    uint256[] public pendingSubs;
    uint256 public nonce;

    constructor(BountyVault _vault) {
        vault = _vault;
        vm.deal(project, 1000 ether);
        vm.deal(hunterA, 100 ether);
        vm.deal(hunterB, 100 ether);
    }

    function createProgram(uint256 fundingSeed) external {
        uint256 funding = 0.1 ether + (fundingSeed % 5 ether);
        vm.prank(project);
        uint256 pid = vault.createProgram{value: funding}(
            "QmScope",
            tiers,
            block.timestamp + 30 days,
            hex"0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
        );
        deposited[pid] = funding;
        programIds.push(pid);
    }

    function fund(uint256 pidSeed, uint256 amountSeed) external {
        if (programIds.length == 0) return;
        uint256 pid = programIds[pidSeed % programIds.length];
        uint256 amount = 0.01 ether + (amountSeed % 1 ether);
        vm.deal(address(this), amount);
        vault.fundProgram{value: amount}(pid);
        deposited[pid] += amount;
    }

    function submit(uint256 pidSeed, uint256 hunterSeed) external {
        if (programIds.length == 0) return;
        uint256 pid = programIds[pidSeed % programIds.length];
        if (!vault.isLive(pid)) return;
        bytes32 h = keccak256(abi.encode(nonce++));
        address hunter = hunterSeed % 2 == 0 ? hunterA : hunterB;
        vm.prank(hunter);
        try vault.submitReport(pid, h, "QmCid") returns (uint256 sid) {
            pendingSubs.push(sid);
        } catch {}
    }

    function approve(uint256 subSeed, uint256 sevSeed) external {
        if (pendingSubs.length == 0) return;
        uint256 idx = subSeed % pendingSubs.length;
        uint256 sid = pendingSubs[idx];
        BountyVault.Submission memory s = vault.getSubmission(sid);
        if (s.status != BountyVault.SubmissionStatus.Pending) return;
        BountyVault.Program memory p = vault.getProgram(s.programId);
        uint8 sev = uint8(sevSeed % 4);
        if (p.tiers[sev] > p.locked) return; // would revert; skip
        uint256 payout = p.tiers[sev];
        vm.prank(project);
        try vault.approveReport(sid, BountyVault.Severity(sev), "") {
            paid[s.programId] += payout;
            _removePending(idx);
        } catch {}
    }

    function reject(uint256 subSeed) external {
        if (pendingSubs.length == 0) return;
        uint256 idx = subSeed % pendingSubs.length;
        uint256 sid = pendingSubs[idx];
        BountyVault.Submission memory s = vault.getSubmission(sid);
        if (s.status != BountyVault.SubmissionStatus.Pending) return;
        vm.prank(project);
        try vault.rejectReport(sid, "invalid") {
            _removePending(idx);
        } catch {}
    }

    function _removePending(uint256 idx) internal {
        pendingSubs[idx] = pendingSubs[pendingSubs.length - 1];
        pendingSubs.pop();
    }

    receive() external payable {}
}

/// @notice Invariants (brief M1): pool accounting never goes negative and a
///   payout never exceeds the funded tiers / pool.
contract BountyVaultInvariantTest is StdInvariant, Test {
    BountyVault public vault;
    VaultHandler public handler;

    function setUp() public {
        vault = new BountyVault();
        handler = new VaultHandler(vault);
        targetContract(address(handler));
    }

    /// Total locked across programs never exceeds the vault's AVAX balance.
    function invariant_lockedNeverExceedsBalance() public view {
        assertLe(vault.totalLocked(), address(vault).balance);
    }

    /// No program ever pays out more than was deposited into it.
    function invariant_paidNeverExceedsDeposited() public view {
        for (uint256 i = 0; i < vault.programCount(); i++) {
            BountyVault.Program memory p = vault.getProgram(i);
            assertLe(p.paidOut, handler.deposited(i));
            // locked + paidOut == deposited (no close/refund in this handler)
            assertEq(p.locked + p.paidOut, handler.deposited(i));
        }
    }
}
