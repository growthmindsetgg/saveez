// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BaseTest} from "./Base.t.sol";
import {EmployeeVault} from "../src/EmployeeVault.sol";
import {Payroll} from "../src/Payroll.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {LossySwapAdapter} from "./mocks/TestFeeds.sol";

/// Payroll fixes: schedules skip unpaid paydays (L-04), the emergency leg computes its own minimum on chain
/// (L-05), and every claim line carries its own minimum (L-05 / I-10).
contract PayrollV2Test is BaseTest {
    event SipSkipped(uint256 indexed runId, address indexed employee, address indexed asset, uint256 sipUsdc, bytes reason);

    // ------------------------------------------------------------------ L-04

    function test_schedule_paysOnePayday_thenNextFutureSlot() public {
        address[] memory emps = new address[](1);
        uint256[] memory amts = new uint256[](1);
        emps[0] = bob;
        amts[0] = 100 * U;
        vm.prank(employer);
        uint256 sid = payroll.createSchedule(emps, amts, 1 days, 0);
        uint256 t0 = block.timestamp;

        vm.warp(t0 + 10 days + 5 hours); // ten paydays missed (treasury was empty)
        vm.prank(employer);
        payroll.deposit(1000 * U);
        vm.prank(bob);
        payroll.runSchedule(sid);
        (,, uint40 nextPayAt,,,,) = payroll.getSchedule(sid);
        assertEq(nextPayAt, t0 + 11 days, "next slot after now, same time of day");
        assertEq(payroll.employerBalance(employer), 900 * U, "one payday paid, not ten");
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Payroll.NotDueYet.selector, t0 + 11 days));
        payroll.runSchedule(sid);
        assertFalse(payroll.scheduleDue(sid));

        vm.warp(t0 + 11 days);
        payroll.runSchedule(sid);
        assertEq(payroll.employerBalance(employer), 800 * U);
    }

    function test_schedule_onTime_movesOneInterval() public {
        address[] memory emps = new address[](1);
        uint256[] memory amts = new uint256[](1);
        emps[0] = bob;
        amts[0] = 100 * U;
        vm.startPrank(employer);
        payroll.deposit(1000 * U);
        uint256 sid = payroll.createSchedule(emps, amts, 7 days, 0);
        vm.stopPrank();
        uint256 t0 = block.timestamp;
        payroll.runSchedule(sid);
        (,, uint40 nextPayAt,,,,) = payroll.getSchedule(sid);
        assertEq(nextPayAt, t0 + 7 days);
    }

    // ------------------------------------------------------------------ L-05: minimum per line

    function test_claim_singleMinOut_refusedForMultiLinePlan() public {
        address[] memory assets = new address[](2);
        uint16[] memory bps = new uint16[](2);
        assets[0] = address(stock);
        assets[1] = address(eth);
        bps[0] = 1000;
        bps[1] = 500;
        vm.prank(alice);
        payroll.setSipPlanMany(assets, bps);
        uint256 runId = _payday(1000 * U, 1);

        vm.prank(alice);
        vm.expectRevert(Payroll.UseClaimMany.selector);
        payroll.claim(runId, aliceBank, 0);

        uint256[] memory one = new uint256[](1);
        vm.prank(alice);
        vm.expectRevert(Payroll.LengthMismatch.selector);
        payroll.claimMany(runId, aliceBank, one);

        uint256[] memory three = new uint256[](3);
        vm.prank(alice);
        vm.expectRevert(Payroll.LengthMismatch.selector);
        payroll.claimMany(runId, aliceBank, three);

        uint256[] memory two = new uint256[](2);
        two[0] = MockQuote(address(swapAdapter)).quote(address(stock), 100 * U);
        two[1] = MockQuote(address(swapAdapter)).quote(address(eth), 50 * U);
        vm.prank(alice);
        payroll.claimMany(runId, aliceBank, two);
        assertEq(_vault(alice).idleOf(address(stock)), two[0]);
        assertEq(_vault(alice).idleOf(address(eth)), two[1]);
    }

    function test_claimWithSipMany_requiresOneMinOutPerAsset() public {
        uint256 runId = _payday(1000 * U, 1);
        address[] memory assets = new address[](2);
        uint16[] memory bps = new uint16[](2);
        assets[0] = address(stock);
        assets[1] = address(eth);
        bps[0] = 1000;
        bps[1] = 1000;
        vm.prank(alice);
        vm.expectRevert(Payroll.LengthMismatch.selector);
        payroll.claimWithSipMany(runId, aliceBank, assets, bps, new uint256[](1));
        vm.prank(alice);
        payroll.claimWithSipMany(runId, aliceBank, assets, bps, new uint256[](2));
    }

    function test_claim_withNoOrOneLine_stillWorks() public {
        uint256 run1 = _payday(1000 * U, 1);
        vm.prank(alice);
        payroll.claim(run1, aliceBank, 123); // no plan: the minimum is ignored
        assertEq(usdc.balanceOf(aliceBank), 1000 * U);

        vm.prank(alice);
        payroll.setSipPlan(address(stock), 1000);
        uint256 run2 = _payday(1000 * U, 1);
        uint256 q = MockQuote(address(swapAdapter)).quote(address(stock), 100 * U);
        vm.prank(alice);
        payroll.claim(run2, aliceBank, q);
        assertEq(_vault(alice).idleOf(address(stock)), q);

        uint256 run3 = _payday(1000 * U, 1);
        vm.prank(alice);
        payroll.claimWithSip(run3, aliceBank, address(0), 0, 999); // no one-time line
        assertEq(usdc.balanceOf(aliceBank), 2900 * U);
    }

    // ------------------------------------------------------------------ L-05: emergency minimum on chain

    function test_emergencyRule_slippageValidated() public {
        vm.startPrank(alice);
        vm.expectRevert(Payroll.BadSlippage.selector);
        payroll.setEmergencyRule(address(stock), 2000, 1.5e18, 1001);
        payroll.setEmergencyRule(address(stock), 2000, 1.5e18, 1000);
        vm.stopPrank();
        (address s, uint16 sipBps, uint256 threshold, uint16 slip) = payroll.emergencyRuleOf(alice);
        assertEq(s, address(stock));
        assertEq(sipBps, 2000);
        assertEq(threshold, 1.5e18);
        assertEq(slip, 1000);
    }

    /// The claim's minimum was computed for WETH (another asset): ignored, the emergency leg uses its own.
    function test_emergencyLeg_ignoresClaimMinOut_locksCollateral() public {
        EmployeeVault vault = _aliceWithLoan(300 * U);
        vm.startPrank(alice);
        payroll.setEmergencyRule(address(stock), 2000, 1.5e18, 100);
        payroll.setSipPlan(address(eth), 1000);
        vm.stopPrank();
        _setPrice(240e8);
        assertTrue(payroll.emergencyActive(alice));

        uint256 runId = _payday(5000 * U, 1);
        uint256 collBefore = vault.collateralOf(address(stock));
        uint256 bankBefore = usdc.balanceOf(aliceBank);
        uint256 ethMinOut = MockQuote(address(swapAdapter)).quote(address(eth), 500 * U); // huge in stock units
        vm.prank(alice);
        payroll.claim(runId, aliceBank, ethMinOut);
        uint256 expected = MockQuote(address(swapAdapter)).quote(address(stock), 1000 * U); // 20% of 5,000
        assertEq(vault.collateralOf(address(stock)) - collBefore, expected, "20% locked as collateral");
        assertEq(usdc.balanceOf(aliceBank) - bankBefore, 4000 * U, "the rest paid in USDC");
    }

    /// The pool fills further below the oracle than the rule allows: the emergency buy is refused on chain
    /// (paid in USDC); within the limit it runs.
    function test_emergencyLeg_onChainMinimum_enforced() public {
        LossySwapAdapter lossy = new LossySwapAdapter(swapAdapter, IERC20(address(usdc)));
        vm.prank(demoAdmin);
        stock.setMinter(address(lossy), true);
        Payroll p2 = new Payroll(IERC20(address(usdc)), factory, lossy, address(0), 0, 1 days, guard);
        vm.prank(employer);
        usdc.approve(address(p2), type(uint256).max);

        EmployeeVault vault = _aliceWithLoan(300 * U);
        vm.prank(alice);
        p2.setEmergencyRule(address(stock), 2000, 1.5e18, 100); // at most 1% below the oracle
        _setPrice(240e8);
        assertTrue(p2.emergencyActive(alice));

        address[] memory emps = new address[](1);
        uint256[] memory amts = new uint256[](1);
        emps[0] = alice;
        amts[0] = 1000 * U;

        lossy.setLossBps(200); // 2% below the oracle
        vm.prank(employer);
        uint256 run1 = p2.depositAndCreateRun(1000 * U, emps, amts);
        uint256 collBefore = vault.collateralOf(address(stock));
        uint256 bankBefore = usdc.balanceOf(aliceBank);
        vm.prank(alice);
        p2.claim(run1, aliceBank, 0);
        assertEq(vault.collateralOf(address(stock)), collBefore, "refused: worse than the rule allows");
        assertEq(usdc.balanceOf(aliceBank) - bankBefore, 1000 * U, "that share paid in USDC instead");

        lossy.setLossBps(50); // 0.5% below: within 1%
        vm.prank(employer);
        uint256 run2 = p2.depositAndCreateRun(1000 * U, emps, amts);
        vm.prank(alice);
        p2.claim(run2, aliceBank, 0);
        uint256 fair = MockQuote(address(swapAdapter)).quote(address(stock), 200 * U);
        assertEq(vault.collateralOf(address(stock)) - collBefore, (fair * 9950) / 10_000, "locked as collateral");
    }

    /// Stale oracle (for example a stock on a weekend): the emergency leg is skipped, the salary is paid.
    function test_emergencyLeg_stalePrice_skipped_salaryPaid() public {
        PriceGuard strict = _newGuard(26 hours, 2 hours, address(0));
        Payroll p2 = new Payroll(IERC20(address(usdc)), factory, swapAdapter, address(0), 0, 1 days, strict);
        vm.prank(employer);
        usdc.approve(address(p2), type(uint256).max);
        EmployeeVault vault = _aliceWithLoan(300 * U);
        vm.prank(alice);
        p2.setEmergencyRule(address(stock), 2000, 1.5e18, 100);
        _setPrice(240e8);
        (,,, uint256 at,) = feed.latestRoundData();
        vm.warp(block.timestamp + 27 hours);
        assertTrue(p2.emergencyActive(alice));

        address[] memory emps = new address[](1);
        uint256[] memory amts = new uint256[](1);
        emps[0] = alice;
        amts[0] = 1000 * U;
        vm.prank(employer);
        uint256 runId = p2.depositAndCreateRun(1000 * U, emps, amts);
        uint256 collBefore = vault.collateralOf(address(stock));
        uint256 bankBefore = usdc.balanceOf(aliceBank);
        vm.expectEmit(true, true, true, true, address(p2));
        emit SipSkipped(
            runId, alice, address(stock), 200 * U, abi.encodeWithSelector(PriceGuard.StalePrice.selector, address(stock), at)
        );
        vm.prank(alice);
        p2.claim(runId, aliceBank, 0);
        assertEq(vault.collateralOf(address(stock)), collBefore);
        assertEq(usdc.balanceOf(aliceBank) - bankBefore, 1000 * U);
    }
}

interface MockQuote {
    function quote(address stock, uint256 usdcIn) external view returns (uint256);
}
