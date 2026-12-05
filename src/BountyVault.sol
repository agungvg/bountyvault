// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title BountyVault — on-chain bug bounty escrow for Avalanche C-Chain (v1)
/// @notice One vault hosts bug bounty programs. A project creates a program,
///   locks AVAX in it, and publishes scope as an IPFS CID. Hunters submit
///   reports as an on-chain hash commit (keccak256 of the plaintext) plus the
///   IPFS CID of the report ciphertext (encrypted to the project's public
///   key, so only the project can read it). The project approves (contract
///   pays the fixed severity tier immediately) or rejects (funds stay).
///   The project cannot withdraw while any submission is unreviewed, and
///   can only close/refund after the deadline with no pending reviews.
/// @dev Design reference: Hats Finance hats-contracts (MIT) — vault
///   accounting, withdrawals blocked while a claim is active, and a
///   registry/factory deploying vaults. Deliberately NOT taken from Hats:
///   no ERC4626 shares, no $HAT token / reward controllers, no committee,
///   no Kleros arbitrator, no percentage-based bounty math — fixed severity
///   tiers instead, and the project owner is the judge in v1 (stated openly).
///   No OpenZeppelin imports: minimal own ReentrancyGuard below (the OZ
///   submodule install was flagged by an execution-risk check, so this
///   contract is dependency-free by design).
contract BountyVault {
    // ---- minimal reentrancy guard (own code, no dependency) ----
    uint256 private _locked = 1;
    modifier nonReentrant() {
        require(_locked == 1, "reentrant");
        _locked = 2;
        _;
        _locked = 1;
    }

    enum Severity {
        Critical, // 0
        High, // 1
        Medium, // 2
        Low // 3
    }

    enum SubmissionStatus {
        Pending,
        Approved,
        Rejected
    }

    struct Program {
        address project;
        string scopeCid; // IPFS CID of scope text (repos, URLs, out-of-scope)
        bytes projectPubKey; // encryption public key for hunter reports
        uint256[4] tiers; // fixed payouts: [Critical, High, Medium, Low] in wei
        uint256 deadline;
        uint256 locked; // AVAX escrowed for this program, not yet paid/refunded
        uint256 paidOut; // total AVAX paid to hunters for this program
        uint256 pendingCount; // submissions awaiting review
        bool closed;
    }

    struct Submission {
        uint256 programId;
        address hunter;
        bytes32 reportHash; // keccak256(reportPlaintext)
        string ipfsCid; // CID of the encrypted report on IPFS
        uint256 submittedAt; // block.timestamp — first-submission-wins proof
        SubmissionStatus status;
        Severity severity; // set on approval
        string reason; // set on rejection
        string rationaleCid; // set on approval: CID of the severity rationale ("" = none given)
    }

    uint256 public programCount;
    uint256 public submissionCount;
    mapping(uint256 => Program) private programs;
    mapping(uint256 => Submission) private submissions;
    // programId => reportHash => already submitted (first-submission-wins)
    mapping(uint256 => mapping(bytes32 => bool)) private hashSubmitted;

    event ProgramCreated(
        uint256 indexed programId,
        address indexed project,
        string scopeCid,
        uint256 deadline
    );
    event ProgramFunded(uint256 indexed programId, address indexed funder, uint256 amount, uint256 locked);
    event ReportSubmitted(
        uint256 indexed submissionId,
        uint256 indexed programId,
        address indexed hunter,
        bytes32 reportHash,
        string ipfsCid,
        uint256 submittedAt
    );
    event ReportApproved(
        uint256 indexed submissionId,
        uint256 indexed programId,
        address indexed hunter,
        uint8 severity,
        uint256 payout,
        string rationaleCid
    );
    event ReportRejected(
        uint256 indexed submissionId,
        uint256 indexed programId,
        address indexed hunter,
        string reason
    );
    event ProgramClosed(uint256 indexed programId, address indexed project, uint256 refund);
    event DeadlineExtended(uint256 indexed programId, uint256 oldDeadline, uint256 newDeadline);

    error InvalidTiers();
    error InvalidDeadline();
    error InvalidScopeCid();
    error InvalidPubKey();
    error ProgramNotFound();
    error ProgramAlreadyClosed();
    error ProgramNotLive();
    error NotProject();
    error SubmissionNotFound();
    error SubmissionNotPending();
    error DuplicateReport();
    error InvalidReportHash();
    error InvalidIpfsCid();
    error PayoutExceedsPool();
    error PendingSubmissionsExist();
    error DeadlineNotReached();
    error DeadlineAlreadyPassed();
    error InvalidSeverity();
    error InvalidReason();
    error NoFundsToRefund();

    /// @notice Create a program. Value sent funds it immediately; the
    ///   program is only "live" once locked >= Critical tier (see isLive).
    function createProgram(
        string calldata scopeCid,
        uint256[4] calldata tiers,
        uint256 deadline,
        bytes calldata projectPubKey
    ) external payable returns (uint256 programId) {
        if (bytes(scopeCid).length == 0) revert InvalidScopeCid();
        if (projectPubKey.length == 0) revert InvalidPubKey();
        if (deadline <= block.timestamp) revert InvalidDeadline();
        // Fixed tiers: all > 0, non-increasing Critical >= High >= Medium >= Low.
        if (
            tiers[0] == 0 || tiers[1] == 0 || tiers[2] == 0 || tiers[3] == 0 ||
            tiers[0] < tiers[1] || tiers[1] < tiers[2] || tiers[2] < tiers[3]
        ) revert InvalidTiers();

        programId = programCount;
        programCount += 1;
        Program storage p = programs[programId];
        p.project = msg.sender;
        p.scopeCid = scopeCid;
        p.projectPubKey = projectPubKey;
        p.tiers = tiers;
        p.deadline = deadline;
        p.locked = msg.value;

        emit ProgramCreated(programId, msg.sender, scopeCid, deadline);
        if (msg.value > 0) emit ProgramFunded(programId, msg.sender, msg.value, msg.value);
    }

    /// @notice Top up a program's pool. Anyone may fund; only the project
    ///   can ever withdraw (via closeProgram refund).
    function fundProgram(uint256 programId) external payable {
        Program storage p = _program(programId);
        if (p.closed) revert ProgramAlreadyClosed();
        p.locked += msg.value;
        emit ProgramFunded(programId, msg.sender, msg.value, p.locked);
    }

    /// @notice Hunter commits a report: hash + IPFS CID + timestamp on-chain.
    ///   The finding itself never touches the chain. Same hash twice on the
    ///   same program reverts — first submission wins by timestamp.
    function submitReport(uint256 programId, bytes32 reportHash, string calldata ipfsCid)
        external
        returns (uint256 submissionId)
    {
        Program storage p = _program(programId);
        if (p.closed) revert ProgramAlreadyClosed();
        if (!isLive(programId)) revert ProgramNotLive();
        if (block.timestamp > p.deadline) revert DeadlineAlreadyPassed();
        if (reportHash == bytes32(0)) revert InvalidReportHash();
        if (bytes(ipfsCid).length == 0) revert InvalidIpfsCid();
        if (hashSubmitted[programId][reportHash]) revert DuplicateReport();

        submissionId = submissionCount;
        submissionCount += 1;
        hashSubmitted[programId][reportHash] = true;
        submissions[submissionId] = Submission({
            programId: programId,
            hunter: msg.sender,
            reportHash: reportHash,
            ipfsCid: ipfsCid,
            submittedAt: block.timestamp,
            status: SubmissionStatus.Pending,
            severity: Severity.Low,
            reason: "",
            rationaleCid: ""
        });
        p.pendingCount += 1;

        emit ReportSubmitted(submissionId, programId, msg.sender, reportHash, ipfsCid, block.timestamp);
    }

    /// @notice Project approves: contract pays the fixed tier immediately.
    /// @param rationaleCid CID of why this severity was chosen (impact, scope reference).
    ///   Optional: "" means no rationale. Same model as scope and reports: CID on chain,
    ///   content off chain, so the reasoning behind the tier can't be rewritten later.
    function approveReport(uint256 submissionId, Severity severity, string calldata rationaleCid)
        external
        nonReentrant
    {
        Submission storage s = _submission(submissionId);
        Program storage p = _program(s.programId);
        if (msg.sender != p.project) revert NotProject();
        if (s.status != SubmissionStatus.Pending) revert SubmissionNotPending();
        if (uint8(severity) > 3) revert InvalidSeverity();

        uint256 payout = p.tiers[uint8(severity)];
        if (payout > p.locked) revert PayoutExceedsPool();

        s.status = SubmissionStatus.Approved;
        s.severity = severity;
        s.rationaleCid = rationaleCid;
        p.pendingCount -= 1;
        p.locked -= payout;
        p.paidOut += payout;

        (bool ok, ) = s.hunter.call{value: payout}("");
        require(ok, "payout transfer failed");

        emit ReportApproved(submissionId, s.programId, s.hunter, uint8(severity), payout, rationaleCid);
    }

    /// @notice Project rejects: funds stay in the vault, reason recorded.
    function rejectReport(uint256 submissionId, string calldata reason) external {
        Submission storage s = _submission(submissionId);
        Program storage p = _program(s.programId);
        if (msg.sender != p.project) revert NotProject();
        if (s.status != SubmissionStatus.Pending) revert SubmissionNotPending();
        if (bytes(reason).length == 0) revert InvalidReason();

        s.status = SubmissionStatus.Rejected;
        s.reason = reason;
        p.pendingCount -= 1;

        emit ReportRejected(submissionId, s.programId, s.hunter, reason);
    }

    /// @notice After the deadline, with no pending reviews, refund the
    ///   remainder to the project and close the program.
    function closeProgram(uint256 programId) external nonReentrant {
        Program storage p = _program(programId);
        if (msg.sender != p.project) revert NotProject();
        if (p.closed) revert ProgramAlreadyClosed();
        if (p.pendingCount > 0) revert PendingSubmissionsExist();
        if (block.timestamp < p.deadline) revert DeadlineNotReached();

        uint256 refund = p.locked;
        if (refund == 0) revert NoFundsToRefund();
        p.locked = 0;
        p.closed = true;

        (bool ok, ) = p.project.call{value: refund}("");
        require(ok, "refund transfer failed");

        emit ProgramClosed(programId, p.project, refund);
    }

    /// @notice Project may extend the deadline any time before expiry.
    function extendDeadline(uint256 programId, uint256 newDeadline) external {
        Program storage p = _program(programId);
        if (msg.sender != p.project) revert NotProject();
        if (p.closed) revert ProgramAlreadyClosed();
        if (block.timestamp >= p.deadline) revert DeadlineAlreadyPassed();
        if (newDeadline <= p.deadline) revert InvalidDeadline();

        uint256 old = p.deadline;
        p.deadline = newDeadline;
        emit DeadlineExtended(programId, old, newDeadline);
    }

    /// @notice A program is live once funded to at least the Critical tier.
    function isLive(uint256 programId) public view returns (bool) {
        Program storage p = _program(programId);
        return !p.closed && p.locked >= p.tiers[0];
    }

    function getProgram(uint256 programId) external view returns (Program memory) {
        return _program(programId);
    }

    function getSubmission(uint256 submissionId) external view returns (Submission memory) {
        return _submission(submissionId);
    }

    /// @notice Sum of all programs' locked funds. Invariant: this must
    ///   never exceed address(this).balance.
    function totalLocked() external view returns (uint256 sum) {
        for (uint256 i = 0; i < programCount; i++) {
            sum += programs[i].locked;
        }
    }

    function _program(uint256 programId) private view returns (Program storage) {
        if (programId >= programCount) revert ProgramNotFound();
        return programs[programId];
    }

    function _submission(uint256 submissionId) private view returns (Submission storage) {
        if (submissionId >= submissionCount) revert SubmissionNotFound();
        return submissions[submissionId];
    }

    // Native AVAX only; no receive() for stray transfers — funding goes
    // through createProgram / fundProgram so it is always attributed.
}
