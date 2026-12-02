// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Borrowing against total collateral on a fork of Robinhood Chain mainnet (docs/BORROW-BASKET.md, section 4.1):
// the REAL deployment logic (script/DeployRobinhood.s.sol), the real NVDA market (MorphoChainlinkOracleV2, does not
// refuse a stale or paused price) and the real AAPL market (custom oracle, refuses a token feed older than 97 h,
// a USDG / USD feed older than 25 h, or a raised oraclePaused()). One EmployeeVault multicall borrows on both.
// Read only: nothing is sent.
//
//   $env:FOUNDRY_PROFILE="fork"; forge test --match-contract BasketFork -vv; $env:FOUNDRY_PROFILE=$null

import {RobinhoodForkBase} from "./RobinhoodForkBase.sol";
import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";
import {EmployeeVault} from "../../src/EmployeeVault.sol";

interface IOraclePausedFlag {
    function oraclePaused() external view returns (bool);
}

contract BasketForkTest is RobinhoodForkBase {
    DeployRobinhood.Deployed internal d;
    address internal treasury = makeAddr("treasury");
    address internal keeper = makeAddr("keeper");
    address internal alice = makeAddr("alice");
    EmployeeVault internal vault;
    DeployRobinhood.AssetCfg internal nvda;
    DeployRobinhood.AssetCfg internal aapl;

    function setUp() public {
        _fork();
        d = script.deploy(_config(treasury, 15, keeper));
        nvda = cfg[_idx("NVDA")];
        aapl = cfg[_idx("AAPL")];
        vault = EmployeeVault(d.factory.createVault(alice));
        _fund(alice, 10_000 * U);
        vm.startPrank(alice);
        USDG.approve(address(d.router), type(uint256).max);
        USDG.approve(address(vault), type(uint256).max);
        // One-time buys (free) straight into the vault, through the real pools.
        uint256 n = d.router.invest(nvda.token, 1000 * U, 0);
        uint256 a = d.router.invest(aapl.token, 1000 * U, 0);
        // Lock both and borrow on both in ONE transaction.
        bytes[] memory calls = new bytes[](4);
        calls[0] = abi.encodeCall(EmployeeVault.addCollateral, (nvda.token, n));
        calls[1] = abi.encodeCall(EmployeeVault.addCollateral, (aapl.token, a));
        calls[2] = abi.encodeCall(EmployeeVault.borrow, (nvda.token, 0, 50 * U, alice));
        calls[3] = abi.encodeCall(EmployeeVault.borrow, (aapl.token, 0, 80 * U, alice));
        vault.multicall(calls);
        vm.stopPrank();
    }

    function _bothLegs(uint256 n, uint256 a) internal view returns (bytes[] memory calls) {
        calls = new bytes[](2);
        calls[0] = abi.encodeCall(EmployeeVault.borrow, (nvda.token, 0, n, alice));
        calls[1] = abi.encodeCall(EmployeeVault.borrow, (aapl.token, 0, a, alice));
    }

    function _nvdaOnly(uint256 n) internal view returns (bytes[] memory calls) {
        calls = new bytes[](1);
        calls[0] = abi.encodeCall(EmployeeVault.borrow, (nvda.token, 0, n, alice));
    }

    function _repayBoth() internal {
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(EmployeeVault.repay, (nvda.token, type(uint256).max));
        calls[1] = abi.encodeCall(EmployeeVault.repay, (aapl.token, type(uint256).max));
        vm.prank(alice);
        vault.multicall(calls);
        assertEq(vault.debtOf(nvda.token), 0, "NVDA repaid");
        assertEq(vault.debtOf(aapl.token), 0, "AAPL repaid with its oracle refusing");
    }

    /// The three outcomes the web relies on while one leg's oracle refuses: a batch with that leg reverts as a whole,
    /// a batch without it goes through, and repaying every leg (an exit) still works.
    function _threeOutcomes() internal {
        uint256 nDebt = vault.debtOf(nvda.token);
        vm.prank(alice);
        vm.expectRevert();
        vault.multicall(_bothLegs(10 * U, 10 * U));
        assertEq(vault.debtOf(nvda.token), nDebt, "the NVDA part was undone too");

        vm.prank(alice);
        vault.multicall(_nvdaOnly(10 * U));
        assertGe(vault.debtOf(nvda.token), nDebt + 10 * U - 1);

        _repayBoth();
    }

    function test_fork_basket_lockBothAndBorrowOnBoth() public view {
        assertGt(vault.collateralOf(nvda.token), 0);
        assertGt(vault.collateralOf(aapl.token), 0);
        assertGe(vault.debtOf(nvda.token), 50 * U - 1);
        assertGe(vault.debtOf(aapl.token), 80 * U - 1);
        assertEq(USDG.balanceOf(alice), 10_000 * U - 2000 * U + 130 * U, "both loans paid to the wallet");
        assertGt(vault.healthFactor(nvda.token), 1e18);
        assertGt(vault.healthFactor(aapl.token), 1e18);
    }

    function test_fork_basket_aaplFeedOlderThan97h() public {
        _staleFeed(aapl.feed, 98 hours);
        vm.expectRevert();
        vault.healthFactor(aapl.token);
        _threeOutcomes();
    }

    function test_fork_basket_aaplOraclePaused() public {
        vm.mockCall(aapl.token, abi.encodeWithSelector(IOraclePausedFlag.oraclePaused.selector), abi.encode(true));
        vm.expectRevert();
        vault.healthFactor(aapl.token);
        _threeOutcomes();
    }

    /// Repay the paused leg in full, then unlock and withdraw all of it, in one batch, with its oracle still refusing.
    function test_fork_basket_repayThenUnlock_whileAaplOraclePaused() public {
        vm.mockCall(aapl.token, abi.encodeWithSelector(IOraclePausedFlag.oraclePaused.selector), abi.encode(true));
        uint256 locked = vault.collateralOf(aapl.token);
        vm.prank(alice);
        vm.expectRevert();
        vault.removeCollateral(aapl.token, locked / 10);

        bytes[] memory calls = new bytes[](3);
        calls[0] = abi.encodeCall(EmployeeVault.repay, (aapl.token, type(uint256).max));
        calls[1] = abi.encodeCall(EmployeeVault.removeCollateral, (aapl.token, locked));
        calls[2] = abi.encodeCall(EmployeeVault.withdraw, (aapl.token, locked, alice));
        vm.prank(alice);
        vault.multicall(calls);
        assertEq(vault.collateralOf(aapl.token), 0);
        assertGt(vault.debtOf(nvda.token), 0, "the NVDA loan stays open");
    }

    /// A week of real interest, then move part of the AAPL loan to NVDA in one batch. The wallet ends where it started.
    function test_fork_basket_rebalanceAfterAWeek() public {
        vm.warp(block.timestamp + 7 days);
        // Weekday conditions: fresh feeds (the AAPL custom oracle would refuse a 7-day-old feed).
        _freshFeed(aapl.feed);
        _freshFeed(nvda.feed);
        _freshFeed(script.USDG_USD_FEED());

        uint256 wallet = USDG.balanceOf(alice);
        uint256 dN = vault.debtOf(nvda.token);
        uint256 dA = vault.debtOf(aapl.token);
        uint256 fee = vault.borrowFeeOf(aapl.token);
        uint256 hA = vault.healthFactor(aapl.token);
        assertGt(dA, 80 * U, "a week of Morpho interest");
        uint256 x = 30 * U;

        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(EmployeeVault.borrow, (nvda.token, 0, x, alice));
        calls[1] = abi.encodeCall(EmployeeVault.repay, (aapl.token, x));
        vm.prank(alice);
        vault.multicall(calls);

        assertEq(USDG.balanceOf(alice), wallet, "wallet unchanged");
        assertApproxEqAbs(vault.debtOf(nvda.token) - dN, x, 1);
        assertApproxEqAbs(dA - vault.debtOf(aapl.token), x - fee, 2);
        assertGt(vault.healthFactor(aapl.token), hA);
        assertEq(USDG.balanceOf(treasury), fee, "only the AAPL leg's built-up fee");
    }
}
