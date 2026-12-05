// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {BountyVault} from "../src/BountyVault.sol";
import {BountyVaultFactory} from "../src/BountyVaultFactory.sol";

contract BountyVaultTest is Test {
    BountyVaultFactory public factory;
    BountyVault public vault;

    address public project = address(0x1001);
    address public hunter = address(0x2002);
    address public hunter2 = address(0x3003);
    address public stranger = address(0x4004);

    uint256[4] public tiers = [uint256(1 ether), 0.5 ether, 0.2 ether, 0.05 ether];
    string public constant SCOPE = "QmDemoScopeBountyVaultTest1234567890abcdef";
    bytes public constant PUBKEY = hex"0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
    bytes32 public constant HASH1 = keccak256("report: reentrancy in vault");
    bytes32 public constant HASH2 = keccak256("report: oracle manipulation");
    string public constant CID1 = "QmReportCiphertext11111111111111111111111111";
    string public constant CID2 = "QmReportCiphertext22222222222222222222222222";

    function setUp() public {
        factory = new BountyVaultFactory();
        vm.prank(project);
        address v = factory.createVault();
        vault = BountyVault(payable(v));
        vm.deal(project, 100 ether);
        vm.deal(hunter, 10 ether);
        vm.deal(hunter2, 10 ether);
    }

    function _createProgram(uint256 funding) internal returns (uint256 id) {
        vm.prank(project);
        id = vault.createProgram{value: funding}(SCOPE, tiers, block.timestamp + 30 days, PUBKEY);
    }

    function _createLiveProgram() internal returns (uint256 id) {
        return _createProgram(2 ether); // funded >= Critical 1 ether -> live
    }

    function _submit(uint256 pid, address who, bytes32 h, string memory cid)
        internal
        returns (uint256 sid)
    {
        vm.prank(who);
        sid = vault.submitReport(pid, h, cid);
    }

    // ---- create / fund / live ----

    function test_CreateProgramStoresFields() public {
        uint256 id = _createProgram(2 ether);
        BountyVault.Program memory p = vault.getProgram(id);
        assertEq(p.project, project);
        assertEq(p.scopeCid, SCOPE);
        assertEq(p.tiers[0], 1 ether);
        assertEq(p.tiers[3], 0.05 ether);
        assertEq(p.locked, 2 ether);
        assertEq(p.pendingCount, 0);
        assertFalse(p.closed);
        assertTrue(vault.isLive(id));
    }

    function test_CreateProgramNotLiveWhenUnderfunded() public {
        uint256 id = _createProgram(0.5 ether); // < Critical 1 ether
        assertFalse(vault.isLive(id));
    }

    function test_CreateProgramZeroFundingNotLive() public {
        uint256 id = _createProgram(0);
        assertFalse(vault.isLive(id));
        assertEq(vault.getProgram(id).locked, 0);
    }

    function test_CreateRevertsBadTiers() public {
        uint256[4] memory bad = [uint256(0), 0.5 ether, 0.2 ether, 0.05 ether];
        vm.prank(project);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.InvalidTiers.selector));
        vault.createProgram{value: 2 ether}(SCOPE, bad, block.timestamp + 30 days, PUBKEY);
    }

    function test_CreateRevertsIncreasingTiers() public {
        uint256[4] memory bad = [uint256(0.05 ether), 0.5 ether, 0.2 ether, 1 ether];
        vm.prank(project);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.InvalidTiers.selector));
        vault.createProgram{value: 2 ether}(SCOPE, bad, block.timestamp + 30 days, PUBKEY);
    }

    function test_CreateRevertsPastDeadline() public {
        vm.prank(project);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.InvalidDeadline.selector));
        vault.createProgram{value: 2 ether}(SCOPE, tiers, block.timestamp, PUBKEY);
    }

    function test_FundProgramTopsUpToLive() public {
        uint256 id = _createProgram(0.5 ether);
        assertFalse(vault.isLive(id));
        vm.prank(hunter); // anyone may fund
        vault.fundProgram{value: 0.6 ether}(id);
        assertEq(vault.getProgram(id).locked, 1.1 ether);
        assertTrue(vault.isLive(id));
    }

    function test_FactoryTracksVaults() public {
        assertEq(factory.vaultCount(), 1);
        assertTrue(factory.isVault(address(vault)));
        vm.prank(stranger);
        address v2 = factory.createVault();
        assertEq(factory.vaultCount(), 2);
        assertTrue(factory.isVault(v2));
    }

    // ---- submit ----

    function test_SubmitRecordsHashCidTimestamp() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        BountyVault.Submission memory s = vault.getSubmission(sid);
        assertEq(s.programId, pid);
        assertEq(s.hunter, hunter);
        assertEq(s.reportHash, HASH1);
        assertEq(s.ipfsCid, CID1);
        assertEq(s.submittedAt, block.timestamp);
        assertEq(uint256(s.status), 0); // Pending
        assertEq(vault.getProgram(pid).pendingCount, 1);
    }

    function test_SubmitRevertsWhenNotLive() public {
        uint256 pid = _createProgram(0.5 ether);
        vm.prank(hunter);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.ProgramNotLive.selector));
        vault.submitReport(pid, HASH1, CID1);
    }

    function test_SubmitRevertsAfterDeadline() public {
        uint256 pid = _createLiveProgram();
        vm.warp(block.timestamp + 31 days);
        vm.prank(hunter);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.DeadlineAlreadyPassed.selector));
        vault.submitReport(pid, HASH1, CID1);
    }

    function test_DuplicateHashRevertsFirstWins() public {
        uint256 pid = _createLiveProgram();
        _submit(pid, hunter, HASH1, CID1);
        vm.prank(hunter2);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.DuplicateReport.selector));
        vault.submitReport(pid, HASH1, CID2);
    }

    function test_SameHashDifferentProgramOk() public {
        uint256 p1 = _createLiveProgram();
        uint256 p2 = _createLiveProgram();
        _submit(p1, hunter, HASH1, CID1);
        uint256 sid = _submit(p2, hunter2, HASH1, CID1); // same hash, other program: allowed
        assertEq(vault.getSubmission(sid).programId, p2);
    }

    // ---- approve ----

    function test_ApprovePaysFixedTierImmediately() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        uint256 before = hunter.balance;
        vm.prank(project);
        vault.approveReport(sid, BountyVault.Severity.Critical, "");
        assertEq(hunter.balance, before + 1 ether);
        BountyVault.Submission memory s = vault.getSubmission(sid);
        assertEq(uint256(s.status), 1); // Approved
        assertEq(uint256(s.severity), 0);
        BountyVault.Program memory p = vault.getProgram(pid);
        assertEq(p.locked, 1 ether); // 2 - 1
        assertEq(p.paidOut, 1 ether);
        assertEq(p.pendingCount, 0);
    }

    function test_ApproveLowTierPaysLowAmount() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        uint256 before = hunter.balance;
        vm.prank(project);
        vault.approveReport(sid, BountyVault.Severity.Low, "");
        assertEq(hunter.balance, before + 0.05 ether);
        assertEq(vault.getProgram(pid).locked, 1.95 ether);
    }

    function test_ApproveRevertsIfPayoutExceedsPool() public {
        // Fund exactly Critical, then approve Critical twice is impossible
        // (second is not pending). Instead: fund 1 ether, approve Critical
        // (drains pool), then a second pending submission's approval must
        // revert — but its tier payout (Low 0.05) exceeds locked 0.
        uint256 pid = _createProgram(1 ether);
        uint256 s1 = _submit(pid, hunter, HASH1, CID1);
        uint256 s2 = _submit(pid, hunter2, HASH2, CID2);
        vm.prank(project);
        vault.approveReport(s1, BountyVault.Severity.Critical, "");
        assertEq(vault.getProgram(pid).locked, 0);
        vm.prank(project);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.PayoutExceedsPool.selector));
        vault.approveReport(s2, BountyVault.Severity.Low, "");
    }

    function test_ApproveRevertsForNonProject() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.NotProject.selector));
        vault.approveReport(sid, BountyVault.Severity.High, "");
    }

    function test_ApproveRevertsWhenNotPending() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        vm.prank(project);
        vault.approveReport(sid, BountyVault.Severity.Medium, "");
        vm.prank(project);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.SubmissionNotPending.selector));
        vault.approveReport(sid, BountyVault.Severity.Medium, "");
    }

    function test_ApproveStoresRationaleCid() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        string memory rationale = "QmRationaleSeverityHighScopeItem3abcdefghijklmnop";
        vm.prank(project);
        vault.approveReport(sid, BountyVault.Severity.High, rationale);
        BountyVault.Submission memory s = vault.getSubmission(sid);
        assertEq(s.rationaleCid, rationale);
        assertEq(uint256(s.severity), 1);
        assertEq(s.reason, ""); // reason stays for rejections only
    }

    function test_ApproveWithoutRationaleKeepsItEmpty() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        vm.prank(project);
        vault.approveReport(sid, BountyVault.Severity.Medium, "");
        assertEq(vault.getSubmission(sid).rationaleCid, "");
    }

    function test_ApproveEmitsRationaleCid() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        string memory rationale = "QmRationaleCriticalabcdefghijklmnopqrstuvwxyz0123";
        vm.expectEmit(true, true, true, true, address(vault));
        emit BountyVault.ReportApproved(sid, pid, hunter, 0, 1 ether, rationale);
        vm.prank(project);
        vault.approveReport(sid, BountyVault.Severity.Critical, rationale);
    }

    // ---- reject ----

    function test_RejectKeepsFundsAndRecordsReason() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        vm.prank(project);
        vault.rejectReport(sid, "duplicate of prior disclosure");
        BountyVault.Submission memory s = vault.getSubmission(sid);
        assertEq(uint256(s.status), 2); // Rejected
        assertEq(s.reason, "duplicate of prior disclosure");
        assertEq(vault.getProgram(pid).locked, 2 ether); // funds stay
        assertEq(vault.getProgram(pid).pendingCount, 0);
    }

    function test_RejectRevertsForNonProject() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        vm.prank(hunter);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.NotProject.selector));
        vault.rejectReport(sid, "nope");
    }

    // ---- pending lock / close / extend ----

    function test_CloseRevertsWhilePending() public {
        uint256 pid = _createLiveProgram();
        _submit(pid, hunter, HASH1, CID1);
        vm.warp(block.timestamp + 31 days);
        vm.prank(project);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.PendingSubmissionsExist.selector));
        vault.closeProgram(pid);
    }

    function test_CloseRefundsRemainderAfterDeadline() public {
        uint256 pid = _createLiveProgram();
        uint256 before = project.balance;
        vm.warp(block.timestamp + 31 days);
        vm.prank(project);
        vault.closeProgram(pid);
        BountyVault.Program memory p = vault.getProgram(pid);
        assertTrue(p.closed);
        assertEq(p.locked, 0);
        assertEq(project.balance, before + 2 ether);
    }

    function test_CloseRevertsBeforeDeadline() public {
        uint256 pid = _createLiveProgram();
        vm.prank(project);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.DeadlineNotReached.selector));
        vault.closeProgram(pid);
    }

    function test_CloseAfterApproveRefundsRemainder() public {
        uint256 pid = _createLiveProgram();
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        vm.prank(project);
        vault.approveReport(sid, BountyVault.Severity.High, ""); // pays 0.5
        vm.warp(block.timestamp + 31 days);
        uint256 before = project.balance;
        vm.prank(project);
        vault.closeProgram(pid);
        assertEq(project.balance, before + 1.5 ether); // 2 - 0.5
    }

    function test_ExtendDeadline() public {
        uint256 pid = _createLiveProgram();
        uint256 oldDeadline = vault.getProgram(pid).deadline;
        vm.prank(project);
        vault.extendDeadline(pid, oldDeadline + 7 days);
        assertEq(vault.getProgram(pid).deadline, oldDeadline + 7 days);
    }

    function test_ExtendRevertsAfterExpiry() public {
        uint256 pid = _createLiveProgram();
        vm.warp(block.timestamp + 31 days);
        vm.prank(project);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.DeadlineAlreadyPassed.selector));
        vault.extendDeadline(pid, block.timestamp + 7 days);
    }

    function test_ExtendRevertsForNonProject() public {
        uint256 pid = _createLiveProgram();
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(BountyVault.NotProject.selector));
        vault.extendDeadline(pid, block.timestamp + 60 days);
    }

    function test_SubmitAfterExtendWorks() public {
        uint256 pid = _createLiveProgram();
        vm.warp(block.timestamp + 29 days);
        vm.prank(project);
        vault.extendDeadline(pid, block.timestamp + 30 days);
        uint256 sid = _submit(pid, hunter, HASH1, CID1);
        assertEq(uint256(vault.getSubmission(sid).status), 0); // Pending
    }
}
