// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {BaseTest} from "../../Base.t.sol";
import {IPriceAdapter} from "../../../src/interfaces/IAdapters.sol";
import {ChainlinkPriceAdapter} from "../../../src/adapters/ChainlinkPriceAdapter.sol";
import {MockPriceFeed, MockUSDC} from "../../../src/mocks/Mocks.sol";
import {VaultFactory} from "../../../src/VaultFactory.sol";
import {EmployeeVault} from "../../../src/EmployeeVault.sol";
import {SipRouter} from "../../../src/SipRouter.sol";
import {Payroll} from "../../../src/Payroll.sol";
import {GiftBox} from "../../../src/GiftBox.sol";
import {PriceGuard} from "../../../src/PriceGuard.sol";
import {DeployRobinhood} from "../../../script/DeployRobinhood.s.sol";
import {LossySwapAdapter} from "../../mocks/TestFeeds.sol";
import {CorpActionToken, PoolAtPrice} from "./DeltaPoC.t.sol";

// =====================================================================================================
// Tests for the delta-audit fixes (docs/audit/DELTA-CONTRACTS.md, "Fix status") beyond the flipped PoCs.
// =====================================================================================================

/// D-C-03: the slot rule across a real weekend (feeds frozen from Friday evening to Monday's first update).
/// Times are UTC, 27 Nov 2026 is a Friday.
contract DeltaWeekendSlots is Test {
    uint256 internal constant FRI_1400 = 1_795_788_000;
    uint256 internal constant FRI_1500 = 1_795_791_600;
    uint256 internal constant FRI_2100 = 1_795_813_200; // the last feed update before the weekend
    uint256 internal constant SAT_1500 = 1_795_878_000;
    uint256 internal constant SUN_1500 = 1_795_964_400;
    uint256 internal constant MON_1330 = 1_796_045_400; // Monday's first feed update
    uint256 internal constant MON_1500 = 1_796_050_800;

    MockUSDC internal usdc;
    CorpActionToken internal token;
    MockPriceFeed internal feed;
    PriceGuard internal guard;
    SipRouter internal router;
    address internal keeper = makeAddr("keeper");
    address internal alice = makeAddr("alice");

    function setUp() public {
        vm.warp(FRI_1400);
        usdc = new MockUSDC();
        token = new CorpActionToken();
        feed = new MockPriceFeed(100e8, address(this));
        address[] memory tokens = new address[](1);
        address[] memory feeds = new address[](1);
        uint32[] memory ages = new uint32[](1);
        tokens[0] = address(token);
        feeds[0] = address(feed);
        ages[0] = 26 hours;
        ChainlinkPriceAdapter pa = new ChainlinkPriceAdapter(tokens, feeds);
        guard = new PriceGuard(
            IPriceAdapter(address(pa)), IERC20Metadata(address(usdc)), tokens, ages, new uint24[](1), address(0)
        );
        VaultFactory factory = new VaultFactory(tokens, new address[](1), address(0), address(0), 0, 0);
        PoolAtPrice pool = new PoolAtPrice(IERC20(address(usdc)), 100e8);
        router = new SipRouter(IERC20(address(usdc)), factory, pool, guard, address(0), 0, keeper, 100);
        usdc.mint(alice, 100_000e6);
        vm.prank(alice);
        usdc.approve(address(router), type(uint256).max);
    }

    function _run() internal returns (uint256) {
        vm.prank(keeper);
        return router.executePlan(alice, address(token));
    }

    function _plan() internal view returns (SipRouter.Plan memory p) {
        (p.stock, p.usdcPerBuy, p.interval, p.nextBuyAt, p.maxSlippageBps, p.buysLeft, p.runsDone, p.lastBuyAt) =
            router.planOf(alice, address(token));
    }

    /// Daily plan at 15:00. Friday and Saturday run; Sunday's price is too old; Monday's first update arrives at
    /// 13:30, but Sunday's slot is then 22.5 h old (more than half a day), so it is skipped instead of buying
    /// at 13:30 and again at 15:00. Monday's own slot runs at 15:00.
    function test_daily_acrossWeekend_sundaySkipped_noDoubleBuyOnMonday() public {
        vm.prank(alice);
        router.setPlan(address(token), uint96(100e6), 1 days, 100, uint40(FRI_1500), 10);

        vm.warp(FRI_1500);
        _run();
        vm.warp(FRI_2100);
        feed.setPrice(100e8); // Friday's last update
        vm.warp(SAT_1500);
        _run(); // 18 h old price: accepted

        vm.warp(SUN_1500);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, address(token), FRI_2100));
        router.executePlan(alice, address(token));

        vm.warp(MON_1330);
        feed.setPrice(100e8); // markets reopen
        assertFalse(router.planView(alice, address(token)).due, "Sunday's slot is too old to run");
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, MON_1500));
        router.executePlan(alice, address(token));

        vm.warp(MON_1500);
        assertTrue(router.planView(alice, address(token)).due);
        _run();
        SipRouter.Plan memory p = _plan();
        assertEq(p.runsDone, 3, "Friday, Saturday, Monday: Sunday skipped, not caught up");
        assertEq(p.buysLeft, 7);
        assertEq(p.lastBuyAt, MON_1500);
        assertEq(p.nextBuyAt, MON_1500 + 1 days, "back on the 15:00 slot");
        assertEq(usdc.balanceOf(alice), 100_000e6 - 3 * 100e6);
    }

    /// Daily plan: a slot run within half a day is fine, and the next slot is still at least half a day away.
    function test_daily_lateWithinHalfInterval_runs_nextStillOnSlot() public {
        vm.prank(alice);
        router.setPlan(address(token), uint96(100e6), 1 days, 100, uint40(FRI_1500), 10);
        vm.warp(FRI_1500 + 12 hours); // exactly half a day late: still allowed
        feed.setPrice(100e8);
        _run();
        assertEq(_plan().nextBuyAt, FRI_1500 + 1 days, "12 h after this buy");
        vm.warp(FRI_1500 + 1 days);
        feed.setPrice(100e8);
        _run();
        vm.warp(FRI_1500 + 2 days + 12 hours + 1); // one second too late
        feed.setPrice(100e8);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, FRI_1500 + 3 days));
        router.executePlan(alice, address(token));
    }

    /// Weekly plan on Sunday 15:00: the price is too old on Sunday, Monday 13:30 is 22.5 h late (less than half a
    /// week), so it runs then; the next buy is the following Sunday slot, never seconds later, and again lands on
    /// Monday. A slot missed by more than half a week is skipped.
    function test_weekly_sundaySlot_runsMonday_thenNextWeek() public {
        vm.prank(alice);
        router.setPlan(address(token), uint96(100e6), 7 days, 100, uint40(SUN_1500), 10);
        vm.warp(FRI_2100);
        feed.setPrice(100e8);

        vm.warp(SUN_1500);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, address(token), FRI_2100));
        router.executePlan(alice, address(token));

        vm.warp(MON_1330);
        feed.setPrice(100e8);
        assertTrue(router.planView(alice, address(token)).due);
        _run();
        assertEq(_plan().nextBuyAt, SUN_1500 + 7 days, "next Sunday's slot");
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, SUN_1500 + 7 days));
        router.executePlan(alice, address(token));

        // Next weekend: same pattern, exactly one week between the buys.
        vm.warp(FRI_2100 + 7 days);
        feed.setPrice(100e8);
        vm.warp(SUN_1500 + 7 days);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, address(token), FRI_2100 + 7 days));
        router.executePlan(alice, address(token));
        vm.warp(MON_1330 + 7 days);
        feed.setPrice(100e8);
        _run();
        assertEq(_plan().lastBuyAt, MON_1330 + 7 days);
        assertEq(_plan().runsDone, 2);

        // The slot of 13 Dec missed until Thursday (4 days, more than half a week): skipped.
        vm.warp(SUN_1500 + 14 days + 4 days);
        feed.setPrice(100e8);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, SUN_1500 + 21 days));
        router.executePlan(alice, address(token));
        vm.warp(SUN_1500 + 21 days);
        feed.setPrice(100e8);
        _run();
        assertEq(_plan().runsDone, 3);
    }
}

/// D-C-01 / D-C-07 on PriceGuard, D-C-07 per fee tier on SipRouter and GiftBox, D-C-01 on the Payroll emergency
/// leg and GiftBox, D-C-05 / D-C-06 / D-C-11 / D-C-12 details, and the deploy script's pure config checks (D-C-08).
contract DeltaFixesTest is BaseTest {
    bytes4 internal constant ORACLE_PAUSED = 0x7706ba52;
    address internal keeper = makeAddr("keeper");

    function _guardWithFee(uint24 stockFee) internal returns (PriceGuard) {
        address[] memory tokens = new address[](2);
        uint32[] memory ages = new uint32[](2);
        uint24[] memory fees = new uint24[](2);
        tokens[0] = address(stock);
        tokens[1] = address(eth);
        ages[0] = type(uint32).max;
        ages[1] = type(uint32).max;
        fees[0] = stockFee;
        return new PriceGuard(
            IPriceAdapter(address(priceAdapter)), IERC20Metadata(address(usdc)), tokens, ages, fees, address(0)
        );
    }

    /// A guard that found `oraclePaused()` on the stock at deployment (mocked: the local mock token lacks it).
    function _guardWithPauseFlag() internal returns (PriceGuard g) {
        vm.mockCall(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), abi.encode(false));
        g = _guardWithFee(0);
        assertTrue(g.hasOraclePauseFlag(address(stock)));
    }

    function _pauseStockOracle(bool paused) internal {
        vm.mockCall(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), abi.encode(paused));
    }

    function _lossyPool(uint16 lossBps) internal returns (LossySwapAdapter pool) {
        pool = new LossySwapAdapter(swapAdapter, IERC20(address(usdc)));
        pool.setLossBps(lossBps);
        vm.prank(demoAdmin);
        stock.setMinter(address(pool), true);
    }

    // ------------------------------------------------------------------ D-C-01 PriceGuard

    /// An asset without the function (the local mock token, like any non-Robinhood token) is never paused.
    function test_D_C_01_assetWithoutFlag_neverPaused() public {
        PriceGuard g = _guardWithFee(0);
        assertFalse(g.hasOraclePauseFlag(address(stock)));
        assertFalse(g.isOraclePaused(address(stock)));
        (bool ok,,,) = g.priceStatus(address(stock));
        assertTrue(ok);
        assertGt(g.minOut(address(stock), 100 * U, 100), 0);
    }

    /// For an asset that had the flag: refused while raised, also when the call reverts or answers malformed.
    function test_D_C_01_flaggedAsset_pausedRevertOrMalformed_refused() public {
        PriceGuard g = _guardWithPauseFlag();
        assertGt(g.minOut(address(stock), 100 * U, 100), 0);
        _pauseStockOracle(true);
        (bool ok,,,) = g.priceStatus(address(stock));
        assertFalse(ok);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(stock)));
        g.checkedPrice(address(stock));
        vm.mockCallRevert(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), "gone");
        assertTrue(g.isOraclePaused(address(stock)), "revert: fail closed");
        vm.mockCall(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), hex"01");
        assertTrue(g.isOraclePaused(address(stock)), "malformed answer: fail closed");
        _pauseStockOracle(false);
        assertFalse(g.isOraclePaused(address(stock)));
        // The display quote stays unchecked on purpose.
        _pauseStockOracle(true);
        assertGt(g.quote(address(stock), 100 * U), 0);
    }

    /// The Payroll emergency leg is skipped (paid in USDC, SipSkipped with the reason) while the oracle is paused.
    function test_D_C_01_payrollEmergencyLeg_skippedWhileOraclePaused() public {
        PriceGuard g = _guardWithPauseFlag();
        Payroll p2 = new Payroll(IERC20(address(usdc)), factory, swapAdapter, address(0), 0, 1 days, g);
        vm.prank(employer);
        usdc.approve(address(p2), type(uint256).max);
        EmployeeVault vault = _aliceWithLoan(200 * U);
        uint256 collBefore = vault.collateralOf(address(stock));
        vm.prank(alice);
        p2.setEmergencyRule(address(stock), 5000, 10e18, 100);

        address[] memory emps = new address[](1);
        uint256[] memory amts = new uint256[](1);
        emps[0] = alice;
        amts[0] = 1_000 * U;
        vm.prank(employer);
        uint256 runId = p2.depositAndCreateRun(1_000 * U, emps, amts);

        _pauseStockOracle(true);
        uint256 bankBefore = usdc.balanceOf(aliceBank);
        vm.expectEmit(true, true, true, true, address(p2));
        emit Payroll.SipSkipped(
            runId, alice, address(stock), 500 * U, abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(stock))
        );
        vm.prank(alice);
        p2.claim(runId, aliceBank, 0);
        assertEq(usdc.balanceOf(aliceBank) - bankBefore, 1_000 * U, "the salary is never stuck");
        assertEq(vault.collateralOf(address(stock)), collBefore);
    }

    /// GiftBox goes through the same guard: an opening is refused while the oracle is paused (the box stays
    /// pending and refundable) and works once it is lifted.
    function test_D_C_01_D_C_14_giftBox_refusedWhileOraclePaused() public {
        PriceGuard g = _guardWithPauseFlag();
        GiftBox box = new GiftBox(IERC20(address(usdc)), factory, swapAdapter, g);
        assertEq(address(box.priceAdapter()), address(priceAdapter));
        address maya = makeAddr("maya");
        address ravi = makeAddr("ravi");
        usdc.mint(maya, 100 * U);
        address[] memory a = new address[](1);
        uint16[] memory w = new uint16[](1);
        a[0] = address(stock);
        w[0] = 10_000;
        vm.startPrank(maya);
        usdc.approve(address(box), type(uint256).max);
        uint256 id = box.create(ravi, 50 * uint96(U), uint40(block.timestamp + 30 days), GiftBox.Kind.Fixed, a, w);
        vm.stopPrank();
        _pauseStockOracle(true);
        vm.prank(ravi);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(stock)));
        box.open(id, 100, new address[](0), new uint16[](0));
        assertEq(uint8(box.giftOf(id).status), uint8(GiftBox.Status.Pending));
        _pauseStockOracle(false);
        vm.prank(ravi);
        box.open(id, 100, new address[](0), new uint16[](0));
        assertEq(uint8(box.giftOf(id).status), uint8(GiftBox.Status.Opened));
    }

    // ------------------------------------------------------------------ D-C-07 pool fee tiers

    /// The guard refuses a pool fee above 1% and computes floor = quote x (1 - poolFee) x (1 - slippage).
    function test_D_C_07_guardFloor_perTier_andCap() public {
        address[] memory tokens = new address[](1);
        uint32[] memory ages = new uint32[](1);
        uint24[] memory fees = new uint24[](1);
        tokens[0] = address(stock);
        ages[0] = 1 hours;
        fees[0] = 10_001;
        // try/catch, not expectRevert: with expectRevert this forge turns `new` into a deployCode cheatcode whose
        // revert ends the whole test early (it then "passes" without running the rest).
        try new PriceGuard(IPriceAdapter(address(priceAdapter)), IERC20Metadata(address(usdc)), tokens, ages, fees, address(0))
        returns (PriceGuard) {
            revert("a pool fee above 1% must be refused");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(PriceGuard.BadPoolFee.selector, address(stock), uint24(10_001)));
        }

        uint24[4] memory tiers = [uint24(100), 500, 3000, 10_000];
        uint256 q = swapAdapter.quote(address(stock), 1_000 * U);
        for (uint256 i; i < tiers.length; ++i) {
            PriceGuard g = _guardWithFee(tiers[i]);
            assertEq(g.poolFeeOf(address(stock)), tiers[i]);
            assertEq(g.minOut(address(stock), 1_000 * U, 100), (q * (1e6 - tiers[i]) * 9900) / 1e10);
        }
        // On a 0.05% pool the floor moves by only the 5 bps fee: 98.95% of the oracle quote at 1% slippage.
        assertGe(_guardWithFee(500).minOut(address(stock), 1_000 * U, 100), (q * 98_950) / 100_000);
    }

    /// Per fee tier, the app's default 1% plan fills when the pool trades at the oracle (fee + 0.5% impact), and is
    /// refused when the pool is just past fee + 1% (protection unchanged on every tier). Run by the keeper (cap 1%).
    function test_D_C_07_sipRouter_perFeeTier_defaultPlan() public {
        uint24[4] memory tiers = [uint24(100), 500, 3000, 10_000];
        for (uint256 i; i < tiers.length; ++i) {
            uint16 feeBps = uint16(tiers[i] / 100);
            PriceGuard g = _guardWithFee(tiers[i]);
            LossySwapAdapter pool = _lossyPool(feeBps + 101);
            SipRouter r = new SipRouter(IERC20(address(usdc)), factory, pool, g, address(0), 0, keeper, 100);
            address user = makeAddr(string.concat("tier-user-", vm.toString(tiers[i])));
            usdc.mint(user, 1_000 * U);
            vm.startPrank(user);
            usdc.approve(address(r), type(uint256).max);
            r.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 10);
            vm.stopPrank();

            vm.prank(keeper);
            vm.expectRevert(bytes("slippage"));
            r.executePlan(user, address(stock)); // fee + 1.01% below the oracle: refused

            pool.setLossBps(feeBps + 50); // fee + 0.5% impact: fills
            vm.prank(keeper);
            assertGt(r.executePlan(user, address(stock)), 0, vm.toString(tiers[i]));
        }
    }

    /// GiftBox floors are fee-aware too: a 1% pool opens at 1% slippage.
    function test_D_C_07_giftBox_onePercentPool_opens() public {
        LossySwapAdapter pool = _lossyPool(150); // 1% fee + 0.5% impact
        GiftBox box = new GiftBox(IERC20(address(usdc)), factory, pool, _guardWithFee(10_000));
        address maya = makeAddr("maya");
        address ravi = makeAddr("ravi");
        usdc.mint(maya, 100 * U);
        address[] memory a = new address[](1);
        uint16[] memory w = new uint16[](1);
        a[0] = address(stock);
        w[0] = 10_000;
        vm.startPrank(maya);
        usdc.approve(address(box), type(uint256).max);
        uint256 id = box.create(ravi, 50 * uint96(U), uint40(block.timestamp + 30 days), GiftBox.Kind.Fixed, a, w);
        vm.stopPrank();
        vm.prank(ravi);
        box.open(id, 100, new address[](0), new uint16[](0));
    }

    // ------------------------------------------------------------------ D-C-05 earn fee base

    /// A withdrawal larger than the interest takes the interest first and only the rest from the principal.
    function test_D_C_05_withdrawalBeyondInterest_reducesPrincipalByTheExcessOnly() public {
        VaultFactory ff = new VaultFactory(_tokens(), _adapters(), address(yieldAdapter), makeAddr("fees"), 0, 20);
        EmployeeVault v = EmployeeVault(ff.createVault(alice));
        usdc.mint(alice, 10_000 * U);
        vm.startPrank(alice);
        usdc.approve(address(v), type(uint256).max);
        v.earn(10_000 * U);
        vm.stopPrank();
        usdc.mint(address(yieldVault), 1_000 * U);
        vm.warp(block.timestamp + 365 days);
        vm.prank(alice);
        v.stopEarning(3_000 * U, alice); // ~980 of interest after the fee, then ~2,020 of principal
        assertApproxEqAbs(v.earnPrincipal(), 10_000 * U - (3_000 * U - (1_000 * U - 20 * U)), 2);
        assertEq(v.earnFeeOwed(), 0, "the year's fee was taken from the interest");
    }

    // ------------------------------------------------------------------ D-C-06 emergency rule values

    function test_D_C_06_emergencyRule_values() public {
        vm.startPrank(alice);
        vm.expectRevert(Payroll.BadSlippage.selector);
        payroll.setEmergencyRule(address(stock), 2000, 1.5e18, 1001);
        vm.expectRevert(abi.encodeWithSelector(Payroll.EmergencySlippageTooLow.selector, uint16(50)));
        payroll.setEmergencyRule(address(stock), 2000, 1.5e18, 0);
        vm.expectRevert(Payroll.BadThreshold.selector);
        payroll.setEmergencyRule(address(stock), 2000, 1e18, 100);
        vm.expectRevert(abi.encodeWithSelector(Payroll.UnsupportedStock.selector, address(usdc)));
        payroll.setEmergencyRule(address(usdc), 2000, 1.5e18, 100);
        payroll.setEmergencyRule(address(stock), 2000, 1.5e18, 100);
        // Switching off clears the whole rule, whatever else was passed.
        payroll.setEmergencyRule(address(stock), 0, 7e18, 0);
        vm.stopPrank();
        (address s, uint16 bps, uint256 th, uint16 slip) = payroll.emergencyRuleOf(alice);
        assertEq(s, address(0));
        assertEq(bps, 0);
        assertEq(th, 0);
        assertEq(slip, 0);
        assertEq(payroll.MIN_EMERGENCY_SLIPPAGE_BPS(), 50);
    }

    // ------------------------------------------------------------------ D-C-11 / D-C-12

    /// D-C-11: cancel and re-create cannot buy again within one interval of the last buy.
    function test_D_C_11_cancelAndRecreate_keepsSpacing() public {
        SipRouter r = _newRouter(address(0), 0, keeper);
        usdc.mint(alice, 1_000 * U);
        vm.startPrank(alice);
        usdc.approve(address(r), type(uint256).max);
        r.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 5);
        r.executePlan(alice, address(stock));
        r.cancelPlan(address(stock));
        r.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 5);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, block.timestamp + 1 days));
        r.executePlan(alice, address(stock));
        vm.warp(block.timestamp + 1 days);
        r.executePlan(alice, address(stock));
        vm.stopPrank();
    }

    /// D-C-12: the run list can be read in pages.
    function test_D_C_12_runIdsPage() public {
        for (uint256 i; i < 5; ++i) {
            _payday(10 * U, 10 * U);
        }
        assertEq(payroll.runIdsCount(alice), 5);
        uint256[] memory page = payroll.runIdsPage(alice, 1, 3);
        assertEq(page.length, 3);
        assertEq(page[0], 2);
        assertEq(page[2], 4);
        assertEq(payroll.runIdsPage(alice, 4, 10).length, 1);
        assertEq(payroll.runIdsPage(alice, 5, 10).length, 0);
        assertEq(payroll.runIdsPage(alice, 99, 10).length, 0);
    }

    // ------------------------------------------------------------------ D-C-08 deploy config (pure checks)

    function test_D_C_08_deployScript_configBounds() public {
        DeployRobinhood script = new DeployRobinhood();
        DeployRobinhood.Config memory c;
        c.feeRecipient = makeAddr("fees");
        c.keeper = keeper;
        c.maxPriceAge = 26 hours;
        c.keeperMaxSlippageBps = 100;
        string memory ok = "I understand this costs real money";
        script.checkRunConfig(4663, ok, c);
        script.checkRoles(makeAddr("deployer"), c);

        vm.expectRevert(bytes("KEEPER_ADDRESS must be its own wallet, not the deployer"));
        script.checkRoles(keeper, c);
        c.feeRecipient = keeper;
        vm.expectRevert(bytes("KEEPER_ADDRESS must be its own wallet, not the fee recipient"));
        script.checkRoles(makeAddr("deployer"), c);
        vm.expectRevert(bytes("KEEPER_ADDRESS must be its own wallet, not the fee recipient"));
        script.checkRunConfig(4663, ok, c);

        assertEq(script.priceAge(26 hours), 26 hours);
        vm.expectRevert(bytes("price age must be between 10 minutes and 26 hours"));
        script.priceAge(26 hours + 1);
        vm.expectRevert(bytes("price age must be between 10 minutes and 26 hours"));
        script.priceAge(3 days);
        assertEq(script.keeperSlippage(100), 100);
        vm.expectRevert(bytes("keeper max slippage must be between 25 and 300 bps"));
        script.keeperSlippage(24);
        vm.expectRevert(bytes("keeper max slippage must be between 25 and 300 bps"));
        script.keeperSlippage(301);
        assertEq(script.DEFAULT_KEEPER_MAX_SLIPPAGE_BPS(), 100);
    }

    function _tokens() internal view returns (address[] memory t) {
        t = new address[](2);
        t[0] = address(stock);
        t[1] = address(eth);
    }

    function _adapters() internal view returns (address[] memory a) {
        a = new address[](2);
        a[0] = address(adapter);
        a[1] = address(ethAdapter);
    }
}
