// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./Base.t.sol";
import {EmployeeVault} from "../src/EmployeeVault.sol";
import {SipRouter} from "../src/SipRouter.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Normal users (no employer, no payroll) use the same vault, SIP and borrowing.
contract SipRouterTest is BaseTest {
    SipRouter internal router;
    address internal carol = makeAddr("carol"); // not on any payroll
    address internal keeper = makeAddr("keeper");
    uint16 internal constant BUYS = 52;

    function setUp() public override {
        super.setUp();
        router = _newRouter(address(0), 0, keeper);
        usdc.mint(carol, 10_000 * U);
        vm.prank(carol);
        usdc.approve(address(router), type(uint256).max);
    }

    function _nextBuyAt(address user, address asset) internal view returns (uint40 nextBuyAt) {
        (,,, nextBuyAt,,,,) = router.planOf(user, asset);
    }

    function test_oneTimeInvest_thenBorrowRepayWithdraw() public {
        vm.prank(carol);
        uint256 out = router.invest(address(stock), 1000 * U, 0);
        EmployeeVault vault = _vault(carol);
        assertEq(vault.owner(), carol);
        assertEq(vault.idleOf(address(stock)), out);
        assertEq(out, router.quoteAtOracle(address(stock), 1000 * U));

        vm.startPrank(carol);
        vault.borrow(address(stock), out, 300 * U, carol);
        assertEq(usdc.balanceOf(carol), 9300 * U);
        usdc.approve(address(vault), type(uint256).max);
        vault.repay(address(stock), type(uint256).max);
        vault.withdraw(address(stock), out, carol);
        vm.stopPrank();
        assertEq(stock.balanceOf(carol), out);
    }

    /// v2: the keeper (or the user) runs a due plan once per interval; a stranger is refused (audit M-01).
    function test_recurringPlan_runsOncePerInterval_byKeeper_notByStrangers() public {
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, BUYS);

        vm.prank(keeper);
        uint256 out1 = router.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 9900 * U);
        assertEq(_vault(carol).idleOf(address(stock)), out1);
        assertEq(stock.balanceOf(keeper), 0, "the keeper gets nothing");

        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, block.timestamp + 7 days));
        router.executePlan(carol, address(stock));

        vm.warp(block.timestamp + 7 days);
        vm.prank(attacker);
        vm.expectRevert(SipRouter.NotExecutor.selector);
        router.executePlan(carol, address(stock));

        vm.prank(carol); // the user can always run their own due plan
        router.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 9800 * U);
        assertEq(_vault(carol).idleOf(address(stock)), out1 * 2);
        assertEq(usdc.balanceOf(attacker), 0);
    }

    /// The person picks the slot (for example Monday 11:00 New York time); the first buy waits for it.
    function test_recurringPlan_firstBuyWaitsForChosenSlot() public {
        uint40 slot = uint40(block.timestamp + 2 days);
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, slot, BUYS);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, uint256(slot)));
        router.executePlan(carol, address(stock));
        vm.warp(slot);
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        assertEq(_nextBuyAt(carol, address(stock)), slot + 7 days);
    }

    /// A late trigger does not move the slot: the next buy is still on the chosen weekday and time,
    /// and missed weeks are not bought all at once.
    function test_recurringPlan_lateRunKeepsTheSlot() public {
        uint40 slot = uint40(block.timestamp + 1 days);
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, slot, BUYS);
        vm.warp(uint256(slot) + 15 days + 3 hours); // two weeks and a bit late
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        assertEq(_nextBuyAt(carol, address(stock)), slot + 21 days, "next slot after now, same weekday and time");
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, uint256(slot + 21 days)));
        router.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 9900 * U, "only one buy for the missed weeks");
    }

    function test_recurringPlan_firstBuyAtMostAMonthAhead() public {
        vm.prank(carol);
        vm.expectRevert(SipRouter.BadFirstBuy.selector);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, uint40(block.timestamp + 32 days), BUYS);
    }

    /// team decision: a recurring buy stays free even with a loan open.
    function test_recurringPlan_staysFreeWhenLoanOpen() public {
        vm.startPrank(carol);
        uint256 out = router.invest(address(stock), 1000 * U, 0);
        EmployeeVault vault = _vault(carol);
        vault.borrow(address(stock), out, 300 * U, carol);
        router.setPlan(address(stock), uint96(500 * U), 30 days, 100, 0, BUYS);
        vm.stopPrank();
        uint256 healthBefore = vault.healthFactor(address(stock));
        uint256 collateralBefore = vault.collateralOf(address(stock));
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        assertGt(vault.idleOf(address(stock)), 0, "the new buy is free in the vault");
        assertEq(vault.collateralOf(address(stock)), collateralBefore, "nothing locked automatically");
        assertEq(vault.healthFactor(address(stock)), healthBefore);
    }

    function test_cancelledOrMissingPlan_cannotRun() public {
        vm.prank(keeper);
        vm.expectRevert(SipRouter.NoPlan.selector);
        router.executePlan(carol, address(stock));

        vm.startPrank(carol);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, BUYS);
        router.cancelPlan(address(stock));
        vm.stopPrank();
        vm.prank(keeper);
        vm.expectRevert(SipRouter.NoPlan.selector);
        router.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 10_000 * U);
    }

    function test_planStopsWhenUserRevokesAllowance_orTokenPaused() public {
        vm.startPrank(carol);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, BUYS);
        usdc.approve(address(router), 0);
        vm.stopPrank();
        vm.prank(keeper);
        vm.expectRevert(); // ERC20InsufficientAllowance from the mock USDC
        router.executePlan(carol, address(stock));

        vm.prank(carol);
        usdc.approve(address(router), type(uint256).max);
        vm.prank(demoAdmin);
        stock.setTransfersPaused(true);
        vm.prank(keeper);
        vm.expectRevert(); // TransfersPaused from the mock stock
        router.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 10_000 * U, "nothing was taken");
        assertEq(_nextBuyAt(carol, address(stock)), block.timestamp, "the buy is still due and can be retried");
        (,,,,, uint16 buysLeft, uint32 runsDone,) = router.planOf(carol, address(stock));
        assertEq(buysLeft, BUYS, "a failed run does not count");
        assertEq(runsDone, 0);
    }

    function test_planValidation() public {
        vm.startPrank(carol);
        vm.expectRevert(SipRouter.BadInterval.selector);
        router.setPlan(address(stock), uint96(100 * U), 1 hours, 100, 0, BUYS);
        vm.expectRevert(SipRouter.BadSlippage.selector);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 1001, 0, BUYS);
        vm.expectRevert(SipRouter.ZeroAmount.selector);
        router.setPlan(address(stock), 0, 7 days, 100, 0, BUYS);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.UnsupportedStock.selector, address(usdc)));
        router.setPlan(address(usdc), uint96(100 * U), 7 days, 100, 0, BUYS);
        vm.expectRevert(SipRouter.BadBuyCount.selector); // 0 is not "unlimited"
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, 0);
        vm.expectRevert(SipRouter.BadBuyCount.selector);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, 521);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, 520);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.UnsupportedStock.selector, address(usdc)));
        router.invest(address(usdc), 100 * U, 0);
        vm.stopPrank();
    }

    function test_routerHoldsNothing() public {
        vm.prank(carol);
        router.invest(address(stock), 1000 * U, 0);
        assertEq(usdc.balanceOf(address(router)), 0);
        assertEq(stock.balanceOf(address(router)), 0);
        assertEq(usdc.allowance(address(router), address(swapAdapter)), 0);
    }

    /// Security: a recurring buy must not rely on a frozen (stale) price. Per-asset limit (audit L-06).
    function test_recurringBuy_refusesStalePrice() public {
        guard = _newGuard(26 hours, 2 hours, address(0));
        SipRouter guarded = _newRouter(address(0), 0, keeper);
        vm.startPrank(carol);
        usdc.approve(address(guarded), type(uint256).max);
        guarded.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, BUYS);
        vm.stopPrank();

        // Fresh price: the buy runs.
        vm.prank(keeper);
        guarded.executePlan(carol, address(stock));

        // A week later the feed has not moved (long market closure): the buy is refused, nothing is taken.
        (,,, uint256 updatedAt,) = feed.latestRoundData();
        vm.warp(block.timestamp + 7 days);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, address(stock), updatedAt));
        guarded.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 9900 * U);

        // The price updates again: the buy goes through.
        _setPrice(PRICE);
        vm.prank(keeper);
        guarded.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 9800 * U);

        // One-time buys are made by the user with their own minimum, so they are not blocked.
        vm.warp(block.timestamp + 3 days);
        vm.prank(carol);
        guarded.invest(address(stock), 100 * U, 0);
        assertEq(IERC20(address(stock)).balanceOf(address(guarded)), 0);
    }
}
