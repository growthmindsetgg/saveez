// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./Base.t.sol";
import {SipRouter} from "../src/SipRouter.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {MockSequencerFeed} from "./mocks/TestFeeds.sol";

/// SipRouter v2 rules: who may trigger (M-01), buy countdown and plan end (W-01), streak data, slot kept
/// on edit (L-03), per-asset price age and sequencer check (L-06), and the app view.
contract SipRouterV2Test is BaseTest {
    SipRouter internal router;
    address internal carol = makeAddr("carol");
    address internal keeper = makeAddr("keeper");
    address internal myBot = makeAddr("myBot");

    event PlanExecuted(
        address indexed user,
        address indexed stock,
        address indexed executor,
        uint256 usdcIn,
        uint256 stockOut,
        uint32 runsDone,
        uint16 buysLeft,
        uint40 nextBuyAt
    );
    event PlanEnded(address indexed user, address indexed stock, uint32 runsDone);
    event PlanSet(
        address indexed user,
        address indexed stock,
        uint256 usdcPerBuy,
        uint32 interval,
        uint16 maxSlippageBps,
        uint16 buysLeft,
        uint40 nextBuyAt
    );

    function setUp() public override {
        super.setUp();
        router = _newRouter(address(0), 0, keeper);
        usdc.mint(carol, 10_000 * U);
        vm.prank(carol);
        usdc.approve(address(router), type(uint256).max);
    }

    function _plan(address user, address asset) internal view returns (SipRouter.Plan memory p) {
        (p.stock, p.usdcPerBuy, p.interval, p.nextBuyAt, p.maxSlippageBps, p.buysLeft, p.runsDone, p.lastBuyAt) =
            router.planOf(user, asset);
    }

    // ------------------------------------------------------------------ who may execute (M-01)

    function test_executors_userKeeperApprovedOnly() public {
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 10);
        assertTrue(router.canExecute(carol, carol));
        assertTrue(router.canExecute(carol, keeper));
        assertFalse(router.canExecute(carol, myBot));
        assertTrue(router.keeperAllowed(carol));

        vm.prank(myBot);
        vm.expectRevert(SipRouter.NotExecutor.selector);
        router.executePlan(carol, address(stock));

        // The user approves their own bot.
        vm.prank(carol);
        router.setExecutor(myBot, true);
        assertTrue(router.isExecutor(carol, myBot));
        vm.prank(myBot);
        router.executePlan(carol, address(stock));

        // ...and removes it again.
        vm.warp(block.timestamp + 1 days);
        vm.prank(carol);
        router.setExecutor(myBot, false);
        vm.prank(myBot);
        vm.expectRevert(SipRouter.NotExecutor.selector);
        router.executePlan(carol, address(stock));

        // Approving someone for carol does not let them run another user's plan.
        vm.prank(bob);
        router.setExecutor(attacker, true);
        vm.prank(attacker);
        vm.expectRevert(SipRouter.NotExecutor.selector);
        router.executePlan(carol, address(stock));

        vm.prank(carol);
        vm.expectRevert(SipRouter.ZeroAddress.selector);
        router.setExecutor(address(0), true);
    }

    function test_keeper_optOut_andBackIn() public {
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 10);
        vm.prank(carol);
        router.setKeeperAllowed(false);
        assertTrue(router.keeperBlocked(carol));
        assertFalse(router.keeperAllowed(carol));
        assertFalse(router.canExecute(carol, keeper));
        vm.prank(keeper);
        vm.expectRevert(SipRouter.NotExecutor.selector);
        router.executePlan(carol, address(stock));

        // The user can still run it themself.
        vm.prank(carol);
        router.executePlan(carol, address(stock));

        vm.warp(block.timestamp + 1 days);
        vm.prank(carol);
        router.setKeeperAllowed(true);
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        assertEq(_plan(carol, address(stock)).runsDone, 2);
    }

    function test_noKeeperConfigured_onlyUserAndApproved() public {
        SipRouter r = _newRouter(address(0), 0, address(0));
        assertFalse(r.keeperAllowed(carol));
        assertFalse(r.canExecute(carol, keeper));
        vm.startPrank(carol);
        usdc.approve(address(r), type(uint256).max);
        r.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 3);
        vm.stopPrank();
        vm.prank(keeper);
        vm.expectRevert(SipRouter.NotExecutor.selector);
        r.executePlan(carol, address(stock));
        vm.prank(carol);
        r.executePlan(carol, address(stock));
    }

    // ------------------------------------------------------------------ countdown, end, streak (W-01)

    function test_buysLeft_countsDown_andPlanEndsAtZero() public {
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 3);
        uint256 t0 = block.timestamp;

        vm.prank(keeper);
        uint256 out = router.executePlan(carol, address(stock));
        SipRouter.Plan memory p = _plan(carol, address(stock));
        assertEq(p.buysLeft, 2);
        assertEq(p.runsDone, 1);
        assertEq(p.lastBuyAt, t0);
        assertEq(p.nextBuyAt, t0 + 1 days);

        vm.warp(t0 + 1 days);
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        assertEq(_plan(carol, address(stock)).buysLeft, 1);

        vm.warp(t0 + 2 days);
        vm.expectEmit(true, true, true, true, address(router));
        emit PlanExecuted(carol, address(stock), keeper, 100 * U, out, 3, 0, 0);
        vm.expectEmit(true, true, false, true, address(router));
        emit PlanEnded(carol, address(stock), 3);
        vm.prank(keeper);
        router.executePlan(carol, address(stock));

        p = _plan(carol, address(stock));
        assertEq(p.usdcPerBuy, 0, "plan no longer active");
        assertEq(p.buysLeft, 0);
        assertEq(p.nextBuyAt, 0);
        assertEq(p.runsDone, 3, "history kept for streaks");
        assertEq(p.lastBuyAt, t0 + 2 days);
        assertEq(p.stock, address(stock));

        // A fourth buy never happens, however much allowance is left.
        vm.warp(t0 + 30 days);
        vm.prank(keeper);
        vm.expectRevert(SipRouter.NoPlan.selector);
        router.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 9700 * U, "exactly 3 buys");
    }

    function test_twoPlans_sharedAllowance_eachStopsAtItsOwnCount() public {
        vm.startPrank(carol);
        router.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 2);
        router.setPlan(address(eth), uint96(50 * U), 1 days, 100, 0, 4);
        vm.stopPrank();
        for (uint256 d; d < 10; ++d) {
            vm.startPrank(keeper);
            try router.executePlan(carol, address(stock)) {} catch {}
            try router.executePlan(carol, address(eth)) {} catch {}
            vm.stopPrank();
            vm.warp(block.timestamp + 1 days);
        }
        assertEq(_plan(carol, address(stock)).runsDone, 2);
        assertEq(_plan(carol, address(eth)).runsDone, 4);
        assertEq(usdc.balanceOf(carol), 10_000 * U - 2 * 100 * U - 4 * 50 * U);
    }

    function test_runsDone_keptAcrossEditsCancelAndNewPlan() public {
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 5);
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        vm.warp(block.timestamp + 1 days);

        // Edit: new amount and count, runsDone and lastBuyAt stay.
        vm.prank(carol);
        router.setPlan(address(stock), uint96(200 * U), 1 days, 100, 0, 9);
        SipRouter.Plan memory p = _plan(carol, address(stock));
        assertEq(p.buysLeft, 9);
        assertEq(p.runsDone, 1);
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        assertEq(_plan(carol, address(stock)).runsDone, 2);

        vm.prank(carol);
        router.cancelPlan(address(stock));
        p = _plan(carol, address(stock));
        assertEq(p.usdcPerBuy, 0);
        assertEq(p.runsDone, 2, "cancel keeps the history");

        vm.warp(block.timestamp + 3 days);
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, 1);
        // A new plan never lands sooner than one interval after the last buy, also after a cancel (D-C-11).
        p = _plan(carol, address(stock));
        assertEq(p.nextBuyAt, p.lastBuyAt + 7 days, "a new plan waits one interval after the last buy");
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, p.lastBuyAt + 7 days));
        router.executePlan(carol, address(stock));
        vm.warp(p.lastBuyAt + 7 days);
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        p = _plan(carol, address(stock));
        assertEq(p.runsDone, 3, "lifetime count for this asset");
        assertEq(p.usdcPerBuy, 0, "one-buy plan ended");
    }

    // ------------------------------------------------------------------ L-03: editing keeps the slot

    function test_edit_withZeroFirstBuy_keepsSlot() public {
        uint40 slot = uint40(block.timestamp + 3 days);
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 7 days, 100, slot, 10);
        vm.warp(block.timestamp + 1 days);
        vm.expectEmit(true, true, false, true, address(router));
        emit PlanSet(carol, address(stock), 150 * U, 7 days, 300, 10, slot);
        vm.prank(carol);
        router.setPlan(address(stock), uint96(150 * U), 7 days, 300, 0, 10);
        assertEq(_plan(carol, address(stock)).nextBuyAt, slot);
    }

    function test_edit_neverAllowsSecondBuyWithinInterval() public {
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 30 days, 100, 0, 10);
        vm.prank(keeper);
        router.executePlan(carol, address(stock));
        uint256 last = block.timestamp;
        vm.warp(block.timestamp + 1 hours);

        // An explicit "now" (or any past time) is pushed to one interval after the last buy.
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 30 days, 200, uint40(block.timestamp), 10);
        assertEq(_plan(carol, address(stock)).nextBuyAt, last + 30 days);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, last + 30 days));
        router.executePlan(carol, address(stock));

        // Shortening the interval to daily: next buy one day after the last one, not straight away.
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 1 days, 200, uint40(block.timestamp), 10);
        assertEq(_plan(carol, address(stock)).nextBuyAt, last + 1 days);

        // A later explicit slot is kept as given.
        uint40 later = uint40(block.timestamp + 10 days);
        vm.prank(carol);
        router.setPlan(address(stock), uint96(100 * U), 1 days, 200, later, 10);
        assertEq(_plan(carol, address(stock)).nextBuyAt, later);
    }

    // ------------------------------------------------------------------ L-06: per-asset age, sequencer

    function test_perAssetPriceAge_cryptoTightStockLoose() public {
        guard = _newGuard(26 hours, 2 hours, address(0));
        SipRouter r = _newRouter(address(0), 0, keeper);
        vm.startPrank(carol);
        usdc.approve(address(r), type(uint256).max);
        r.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 10);
        r.setPlan(address(eth), uint96(100 * U), 1 days, 100, 0, 10);
        vm.stopPrank();
        assertEq(r.maxPriceAgeOf(address(stock)), 26 hours);
        assertEq(r.maxPriceAgeOf(address(eth)), 2 hours);

        // Both feeds are 3 hours old: fine for the stock (26 h), too old for ETH (2 h).
        (,,, uint256 ethAt,) = ethFeed.latestRoundData();
        vm.warp(block.timestamp + 3 hours);
        vm.startPrank(keeper);
        r.executePlan(carol, address(stock));
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, address(eth), ethAt));
        r.executePlan(carol, address(eth));
        vm.stopPrank();

        // A fresh ETH price: the ETH buy runs.
        vm.prank(demoAdmin);
        ethFeed.setPrice(ETH_PRICE);
        vm.prank(keeper);
        r.executePlan(carol, address(eth));
    }

    function test_sequencerDown_orJustRestarted_blocksRecurringBuys() public {
        MockSequencerFeed seq = new MockSequencerFeed(0, block.timestamp - 2 hours);
        guard = _newGuard(type(uint32).max, type(uint32).max, address(seq));
        SipRouter r = _newRouter(address(0), 0, keeper);
        vm.startPrank(carol);
        usdc.approve(address(r), type(uint256).max);
        r.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 10);
        vm.stopPrank();

        seq.set(1, block.timestamp - 10 minutes); // down
        vm.prank(keeper);
        vm.expectRevert(PriceGuard.SequencerDown.selector);
        r.executePlan(carol, address(stock));

        seq.set(0, block.timestamp - 30 minutes); // back up 30 minutes ago: grace period
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.SequencerGracePeriod.selector, block.timestamp - 30 minutes));
        r.executePlan(carol, address(stock));
        SipRouter.PlanView memory v = r.planView(carol, address(stock));
        assertFalse(v.sequencerOk);
        assertFalse(v.priceOk);
        assertTrue(v.due);

        vm.warp(block.timestamp + 31 minutes); // more than an hour since the restart
        vm.prank(keeper);
        r.executePlan(carol, address(stock));
        assertEq(usdc.balanceOf(carol), 9900 * U);

        // One-time buys are signed by the user with their own minimum: not blocked.
        seq.set(1, block.timestamp);
        vm.prank(carol);
        r.invest(address(stock), 100 * U, 0);
    }

    // ------------------------------------------------------------------ app view

    function test_planView_everythingTheAppNeeds() public {
        guard = _newGuard(26 hours, 2 hours, address(0));
        SipRouter r = _newRouter(address(0), 0, keeper);
        vm.startPrank(carol);
        usdc.approve(address(r), 1000 * U);
        r.setPlan(address(stock), uint96(100 * U), 7 days, 150, 0, 8);
        vm.stopPrank();
        vm.prank(keeper);
        r.executePlan(carol, address(stock));

        address[] memory assets = new address[](2);
        assets[0] = address(stock);
        assets[1] = address(eth);
        SipRouter.PlanView[] memory vs = r.planViews(carol, assets);
        SipRouter.PlanView memory v = vs[0];
        assertTrue(v.active);
        assertFalse(v.due);
        assertTrue(v.keeperAllowed);
        assertTrue(v.priceOk);
        assertTrue(v.sequencerOk);
        assertEq(v.maxPriceAge, 26 hours);
        assertEq(v.plan.usdcPerBuy, 100 * U);
        assertEq(v.plan.buysLeft, 7);
        assertEq(v.plan.runsDone, 1);
        assertEq(v.plan.maxSlippageBps, 150);
        assertEq(v.usdcStillToSpend, 700 * U);
        assertEq(v.allowance, 900 * U);
        assertEq(v.balance, 9900 * U);
        assertEq(v.invested, 100 * U);
        assertFalse(vs[1].active, "no ETH plan");
        assertEq(vs[1].maxPriceAge, 2 hours);
    }
}
