// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {MarketParams} from "../../src/interfaces/IMorpho.sol";
import {DeployRobinhoodTestnet} from "../../script/DeployRobinhoodTestnet.s.sol";
import {EmployeeVault} from "../../src/EmployeeVault.sol";
import {GiftBox} from "../../src/GiftBox.sol";
import {SellRouter} from "../../src/SellRouter.sol";
import {PriceGuard} from "../../src/PriceGuard.sol";
import {MorphoLendingAdapter} from "../../src/adapters/MorphoLendingAdapter.sol";
import {TestnetUSDG, TestnetStockToken, TestnetPriceFeed, TestnetSwapVenue} from "../../src/mocks/TestnetMocks.sol";

interface IMorphoLiquidate {
    function liquidate(MarketParams memory p, address borrower, uint256 seized, uint256 repaidShares, bytes memory data)
        external
        returns (uint256, uint256);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// @notice Runs script/DeployRobinhoodTestnet.s.sol in-process on chain id 46630 and uses every feature with test
/// money: faucet, one-time buy, sell, recurring plan run by the keeper (exact-floor fill, stale and paused prices),
/// borrow and repay on the real Morpho bytecode (interest from the patched AdaptiveCurveIrm), a liquidation after a
/// test price crash, earn, gifts and payroll with a SIP share. The same script is also broadcast to a local anvil
/// chain by test/testnet/run-anvil-e2e.ps1.
contract DeployRobinhoodTestnetTest is Test {
    uint256 internal constant U = 1e6;

    DeployRobinhoodTestnet internal script;
    DeployRobinhoodTestnet.Deployed internal d;
    DeployRobinhoodTestnet.Config internal c;

    address internal keeper = makeAddr("keeper");
    address internal treasury = makeAddr("treasury");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal employer = makeAddr("employer");
    address internal stranger = makeAddr("stranger");

    // Indexes in assetList().
    uint256 internal constant NVDA = 0;
    uint256 internal constant SPY = 1;
    uint256 internal constant QQQ = 3;
    uint256 internal constant TSLA = 6;
    uint256 internal constant AAPL = 7;

    function setUp() public {
        vm.chainId(46630);
        vm.warp(1_796_100_000);
        script = new DeployRobinhoodTestnet();
        c = DeployRobinhoodTestnet.Config(
            address(script), treasury, DeployRobinhoodTestnet.Fees(15, 10, 10), keeper, 26 hours, 100
        );
        d = script.deploy(c);
    }

    // ------------------------------------------------------------------ guards

    function test_refusesMainnetAndOtherChains() public {
        DeployRobinhoodTestnet s = new DeployRobinhoodTestnet();
        DeployRobinhoodTestnet.Config memory cc = c;
        cc.operator = address(s);
        vm.chainId(4663);
        vm.expectRevert(bytes("SaveEZ testnet deploy: Robinhood Chain TESTNET (46630) only"));
        s.deploy(cc);
        vm.chainId(31337);
        vm.expectRevert(bytes("SaveEZ testnet deploy: Robinhood Chain TESTNET (46630) only"));
        s.deploy(cc);
    }

    function test_configRulesLikeMainnet() public {
        DeployRobinhoodTestnet.Config memory cc = c;
        cc.keeper = cc.operator;
        vm.expectRevert(bytes("TESTNET_KEEPER_ADDRESS must be its own wallet, not the deployer"));
        script.checkConfig(46630, cc);
        cc = c;
        cc.keeper = treasury;
        vm.expectRevert(bytes("TESTNET_KEEPER_ADDRESS must be its own wallet, not the fee recipient"));
        script.checkConfig(46630, cc);
        cc = c;
        cc.keeper = address(0);
        vm.expectRevert(bytes("Set TESTNET_KEEPER_ADDRESS (the SaveEZ keeper bot wallet)"));
        script.checkConfig(46630, cc);
        cc = c;
        cc.fees.sipFeeBps = 21;
        vm.expectRevert(bytes("fee above 20 bps"));
        script.checkConfig(46630, cc);
        vm.expectRevert(bytes("fee above 20 bps (0.2%)"));
        script.bps(21);
        vm.expectRevert(bytes("price age must be between 10 minutes and 26 hours"));
        script.priceAge(26 hours + 1);
        vm.expectRevert(bytes("keeper max slippage must be between 25 and 300 bps"));
        script.keeperSlippage(301);
    }

    // ------------------------------------------------------------------ wiring

    function test_wiring() public view {
        DeployRobinhoodTestnet.TestAsset[] memory cfg = script.assetList();
        assertEq(cfg.length, 10);
        assertEq(d.factory.stockCount(), 10);
        assertEq(d.factory.borrowFeeBps(), 10);
        assertEq(d.factory.earnFeeBps(), 10);
        assertEq(d.factory.feeRecipient(), treasury);
        assertEq(d.factory.yieldAdapter(), address(d.yieldAdapter));
        assertEq(d.router.sipFeeBps(), 15);
        assertEq(d.router.keeper(), keeper);
        assertEq(d.router.keeperMaxSlippageBps(), 100);
        assertEq(address(d.router.swapAdapter()), address(d.venue));
        assertEq(address(d.payroll.swapAdapter()), address(d.venue));
        assertEq(address(d.giftBox.swapAdapter()), address(d.venue));
        assertEq(d.payroll.sipFeeBps(), 15);
        assertEq(d.payroll.minScheduleInterval(), 1 days);
        assertEq(d.priceGuard.sequencerUptimeFeed(), address(0));
        assertEq(address(d.sellRouter.sellAdapter()), address(d.venue));
        assertEq(address(d.sellRouter.priceGuard()), address(d.priceGuard));
        assertEq(d.sellRouter.keeper(), keeper);
        assertEq(d.sellRouter.keeperMaxSlippageBps(), 100);

        assertEq(d.usdg.name(), "SaveEZ Test USDG");
        assertEq(d.usdg.symbol(), "tUSDG");
        assertEq(d.usdg.decimals(), 6);
        assertTrue(d.usdg.IS_TEST_TOKEN());
        assertEq(d.usdg.totalSupply(), script.INITIAL_USDG_SUPPLY());
        assertEq(IERC20(address(d.usdg)).balanceOf(address(d.venue)), script.VENUE_USDG());

        uint256 markets;
        for (uint256 i; i < cfg.length; ++i) {
            TestnetStockToken t = TestnetStockToken(d.tokens[i]);
            assertEq(t.symbol(), string.concat("t", cfg[i].symbol));
            assertEq(t.name(), string.concat("SaveEZ Test ", cfg[i].name));
            assertEq(t.decimals(), 18);
            assertEq(t.balanceOf(address(d.venue)), script.VENUE_STOCK());
            TestnetPriceFeed f = TestnetPriceFeed(d.feeds[i]);
            assertEq(f.latestAnswer(), cfg[i].price);
            assertEq(f.decimals(), 8);
            assertTrue(f.isUpdater(keeper));
            assertEq(d.priceGuard.maxPriceAgeOf(d.tokens[i]), 26 hours);
            assertEq(d.priceGuard.poolFeeOf(d.tokens[i]), cfg[i].fee);
            assertEq(d.venue.feeOf(d.tokens[i]), cfg[i].fee);
            assertEq(d.venue.poolOf(d.tokens[i]), address(d.venue));
            assertTrue(d.priceGuard.hasOraclePauseFlag(d.tokens[i]));
            (bool ok,,,) = d.priceGuard.priceStatus(d.tokens[i]);
            assertTrue(ok, "fresh test price");
            address a = d.factory.lendingAdapterOf(d.tokens[i]);
            assertEq(a, d.lendingAdapters[i]);
            if (cfg[i].lltv == 0) {
                assertEq(a, address(0));
                continue;
            }
            markets++;
            MorphoLendingAdapter la = MorphoLendingAdapter(a);
            assertEq(la.lltv(), cfg[i].lltv);
            assertEq(la.loanToken(), address(d.usdg));
            assertEq(la.irm(), d.irm);
            assertEq(la.availableLiquidity(), script.MARKET_LIQUIDITY());
            // Morpho price = feed price in tUSDG units per token unit, 1e36 scale.
            assertEq(la.oraclePrice(), uint256(cfg[i].price) * 1e16);
            assertGt(la.borrowRatePerSecond(), 0, "IRM answers");
        }
        assertEq(markets, 5);
        assertEq(d.morpho.owner(), address(script));
        bytes32 ds = keccak256(
            abi.encode(keccak256("EIP712Domain(uint256 chainId,address verifyingContract)"), 46630, address(d.morpho))
        );
        assertEq(IMorphoLiquidate(address(d.morpho)).DOMAIN_SEPARATOR(), ds);
    }

    // ------------------------------------------------------------------ faucet

    function test_faucet_rateLimited() public {
        vm.prank(alice);
        d.usdg.faucet();
        assertEq(IERC20(address(d.usdg)).balanceOf(alice), 1_000 * U);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TestnetUSDG.FaucetCooldown.selector, block.timestamp + 1 days));
        d.usdg.faucet();
        // Someone else paying the gas for alice does not get round the limit.
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(TestnetUSDG.FaucetCooldown.selector, block.timestamp + 1 days));
        d.usdg.faucetTo(alice);
        vm.prank(bob);
        d.usdg.faucetTo(bob);
        assertEq(IERC20(address(d.usdg)).balanceOf(bob), 1_000 * U);

        vm.warp(block.timestamp + 1 days);
        vm.prank(alice);
        d.usdg.faucet();
        assertEq(IERC20(address(d.usdg)).balanceOf(alice), 2_000 * U);
    }

    // ------------------------------------------------------------------ buy and sell

    function test_oneTimeBuy_thenSellThroughVenue() public {
        address aapl = d.tokens[AAPL];
        _fund(alice);
        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(d.router), type(uint256).max);
        uint256 atOracle = d.router.quoteAtOracle(aapl, 100 * U);
        uint256 out = d.router.invest(aapl, 100 * U, (atOracle * 99) / 100);
        vm.stopPrank();
        assertEq(out, (atOracle * 9995) / 10_000, "feed price minus the 0.05% fee");
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(alice));
        assertEq(vault.idleOf(aapl), out);

        // Out of the vault, then sold back to the test exchange.
        uint256 cashBefore = IERC20(address(d.usdg)).balanceOf(alice);
        vm.startPrank(alice);
        vault.withdraw(aapl, out, alice);
        IERC20(aapl).approve(address(d.venue), out);
        uint256 quoted = d.venue.quoteSell(aapl, out);
        uint256 got = d.venue.swapExactStockForUsdc(aapl, out, quoted, alice);
        vm.stopPrank();
        assertEq(got, quoted);
        assertEq(IERC20(address(d.usdg)).balanceOf(alice) - cashBefore, got);
        assertApproxEqAbs(got, 99.9 * 1e6, 0.01 * 1e6, "round trip costs two 0.05% fees");

        vm.prank(alice);
        vm.expectRevert();
        d.venue.swapExactStockForUsdc(aapl, 1, 1e30, alice);
    }

    // ------------------------------------------------------------------ recurring plan

    function test_recurringPlan_keeperRunsEveryBuy_atExactFloor() public {
        address nvda = d.tokens[NVDA];
        _fund(alice);
        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(d.router), 150 * U);
        // Zero slippage: the venue fills exactly at PriceGuard's floor (feed quote minus the pool fee).
        d.router.setPlan(nvda, uint96(50 * U), 1 days, 0, 0, 3);
        vm.stopPrank();

        vm.prank(stranger);
        vm.expectRevert(bytes4(keccak256("NotExecutor()")));
        d.router.executePlan(alice, nvda);

        for (uint256 i; i < 3; ++i) {
            vm.prank(keeper);
            d.router.executePlan(alice, nvda);
            if (i < 2) vm.warp(block.timestamp + 1 days);
        }
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(alice));
        uint256 net = 50 * U - (50 * U * 15) / 10_000;
        uint256 perBuy = d.priceGuard.minOut(nvda, net, 0);
        assertEq(vault.idleOf(nvda), perBuy * 3);
        (,,,,, uint16 left, uint32 runs,) = d.router.planOf(alice, nvda);
        assertEq(left, 0);
        assertEq(runs, 3);
        assertEq(IERC20(address(d.usdg)).balanceOf(treasury), ((50 * U * 15) / 10_000) * 3, "SIP fee");
    }

    function test_recurringPlan_staleOrPausedPriceRefused_thenPriceBotPokes() public {
        address nvda = d.tokens[NVDA];
        TestnetPriceFeed feed = TestnetPriceFeed(d.feeds[NVDA]);
        _fund(alice);
        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(d.router), 100 * U);
        d.router.setPlan(nvda, uint96(50 * U), 1 days, 100, uint40(block.timestamp + 27 hours), 2);
        vm.stopPrank();

        // Closed-market simulation: the feed reports its last update, which is now 27 hours old.
        vm.prank(keeper);
        feed.setAlwaysFresh(false);
        uint256 setAt = feed.lastUpdatedAt();
        vm.warp(block.timestamp + 27 hours);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, nvda, setAt));
        d.router.executePlan(alice, nvda);

        // The price bot pokes the feed (script/TestnetPrices.s.sol does this), and the buy runs.
        vm.prank(keeper);
        feed.poke();
        vm.prank(keeper);
        d.router.executePlan(alice, nvda);

        // Corporate-action flag on the test token: refused, fail closed, like mainnet.
        vm.warp(block.timestamp + 1 days);
        vm.prank(keeper);
        feed.poke();
        vm.prank(address(script));
        TestnetStockToken(nvda).setOraclePaused(true);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, nvda));
        d.router.executePlan(alice, nvda);

        // Strangers cannot move test prices.
        vm.prank(stranger);
        vm.expectRevert(TestnetPriceFeed.NotUpdater.selector);
        feed.setPrice(1e8);
    }

    // ------------------------------------------------------------------ borrow and repay

    function test_borrowRepay_withInterestFromPatchedIrm() public {
        address aapl = d.tokens[AAPL];
        _fund(alice);
        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(d.router), type(uint256).max);
        d.router.invest(aapl, 500 * U, 0);
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(alice));
        uint256 idle = vault.idleOf(aapl);
        vault.borrow(aapl, idle, 100 * U, alice);
        vm.stopPrank();
        assertEq(vault.debtOf(aapl), 100 * U);
        assertEq(vault.collateralOf(aapl), idle);

        vm.warp(block.timestamp + 30 days);
        uint256 debt = vault.debtOf(aapl);
        assertGt(debt, 100 * U, "interest accrued through the AdaptiveCurveIrm");
        uint256 owed = vault.totalOwed(aapl);
        assertGt(owed, debt, "SaveEZ borrow fee");

        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(vault), type(uint256).max);
        vault.repay(aapl, type(uint256).max);
        vm.stopPrank();
        assertEq(vault.debtOf(aapl), 0);
        assertGt(IERC20(address(d.usdg)).balanceOf(treasury), 0, "borrow fee paid");

        vm.startPrank(alice);
        vault.removeCollateral(aapl, idle);
        vault.withdraw(aapl, idle, alice);
        vm.stopPrank();
        assertEq(IERC20(aapl).balanceOf(alice), idle);
    }

    function test_priceCrash_letsMorphoLiquidate() public {
        address spy = d.tokens[SPY];
        _fund(alice);
        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(d.router), type(uint256).max);
        d.router.invest(spy, 1_000 * U, 0);
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(alice));
        uint256 idle = vault.idleOf(spy);
        // About 39% of the 77% LLTV at today's test price (cap: 50%).
        vault.borrow(spy, idle, 300 * U, alice);
        vm.stopPrank();

        uint256 limitBefore = vault.borrowLimit(spy);
        assertGt(limitBefore, 0);
        vm.prank(keeper);
        TestnetPriceFeed(d.feeds[SPY]).setPrice(int256(73340791292) / 5);
        assertLt(vault.healthFactor(spy), 1e18, "underwater after an 80% test crash");

        address liquidator = makeAddr("liquidator");
        _fund(liquidator);
        MorphoLendingAdapter la = MorphoLendingAdapter(d.factory.lendingAdapterOf(spy));
        vm.startPrank(liquidator);
        IERC20(address(d.usdg)).approve(address(d.morpho), type(uint256).max);
        IMorphoLiquidate(address(d.morpho)).liquidate(la.marketParams(), address(vault), idle / 2, 0, "");
        vm.stopPrank();
        assertEq(IERC20(spy).balanceOf(liquidator), idle / 2);
    }

    // ------------------------------------------------------------------ SellRouter

    function test_sellRouter_marketSellFromVault_andKeeperFillsLimitOrder() public {
        address meta = d.tokens[4];
        _fund(alice);
        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(d.router), type(uint256).max);
        uint256 bought = d.router.invest(meta, 600 * U, 0);
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(alice));
        vault.setSellRouter(address(d.sellRouter), true);

        // Market sell of half, proceeds to the wallet, at exactly PriceGuard's floor (0 slippage).
        uint256 half = bought / 2;
        uint256 floor = d.priceGuard.minUsdcOut(meta, half, 0);
        uint256 cashBefore = IERC20(address(d.usdg)).balanceOf(alice);
        uint256 out = d.sellRouter.sell(meta, half, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        assertEq(out, floor);
        assertEq(IERC20(address(d.usdg)).balanceOf(alice) - cashBefore, out);

        // Limit order for the rest at 10% above today's test price: not fillable yet.
        uint256 rest = vault.idleOf(meta);
        uint128 limit = uint128((uint256(63721701333) * 110) / 100 / 100); // 8 -> 6 decimals, +10%
        uint256 id =
            d.sellRouter.placeOrder(meta, uint128(rest), limit, 50, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.stopPrank();
        (bool ok, SellRouter.FillCheck why,) = d.sellRouter.canFill(id);
        assertFalse(ok);
        assertEq(uint256(why), uint256(SellRouter.FillCheck.LimitNotReached));

        // The test price rises 12% (keeper wallet, price bot), the keeper fills it into the vault.
        vm.prank(keeper);
        TestnetPriceFeed(d.feeds[4]).setPrice((int256(63721701333) * 112) / 100);
        (ok,,) = d.sellRouter.canFill(id);
        assertTrue(ok);
        vm.prank(keeper);
        uint256 filled = d.sellRouter.fillOrder(id);
        assertGe(filled, (rest * limit + 1e18 - 1) / 1e18);
        assertEq(vault.idleOf(meta), 0);
        assertEq(IERC20(address(d.usdg)).balanceOf(address(vault)), filled);
    }

    // ------------------------------------------------------------------ earn

    function test_earn_paysInterest_minusEarnFee() public {
        _fund(alice);
        EmployeeVault vault = EmployeeVault(d.factory.createVault(alice));
        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(vault), 500 * U);
        vault.earn(500 * U);
        vm.stopPrank();
        assertApproxEqAbs(vault.earningBalance(), 500 * U, 1);

        vm.warp(block.timestamp + 365 days);
        assertApproxEqAbs(d.yieldVault.totalAssets(), 520 * U, 1, "4% a year");
        uint256 before = IERC20(address(d.usdg)).balanceOf(alice);
        vm.prank(alice);
        vault.stopEarning(type(uint256).max, alice);
        uint256 got = IERC20(address(d.usdg)).balanceOf(alice) - before;
        // 20 tUSDG interest, earn fee 0.1% a year of 500 = 0.5 tUSDG, taken only from the interest.
        assertApproxEqAbs(got, 519.5 * 1e6, 0.01 * 1e6);
        assertApproxEqAbs(IERC20(address(d.usdg)).balanceOf(treasury), 0.5 * 1e6, 0.01 * 1e6);
    }

    // ------------------------------------------------------------------ gift and payroll

    function test_gift_openedIntoRecipientVault() public {
        _fund(alice);
        address[] memory assets = new address[](2);
        uint16[] memory weights = new uint16[](2);
        assets[0] = d.tokens[SPY];
        assets[1] = d.tokens[QQQ];
        weights[0] = 6000;
        weights[1] = 4000;
        vm.startPrank(alice);
        IERC20(address(d.usdg)).approve(address(d.giftBox), 100 * U);
        uint256 id =
            d.giftBox.create(bob, uint96(100 * U), uint40(block.timestamp + 7 days), GiftBox.Kind.Fixed, assets, weights);
        vm.stopPrank();

        vm.prank(bob);
        d.giftBox.open(id, 0, new address[](0), new uint16[](0));
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(bob));
        assertEq(vault.idleOf(d.tokens[SPY]), d.priceGuard.minOut(d.tokens[SPY], 60 * U, 0));
        assertEq(vault.idleOf(d.tokens[QQQ]), d.priceGuard.minOut(d.tokens[QQQ], 40 * U, 0));
    }

    function test_payroll_claimWithSipShare() public {
        _fund(employer);
        address[] memory employees = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        employees[0] = alice;
        amounts[0] = 500 * U;
        vm.startPrank(employer);
        IERC20(address(d.usdg)).approve(address(d.payroll), 500 * U);
        uint256 runId = d.payroll.depositAndCreateRun(500 * U, employees, amounts);
        vm.stopPrank();

        address tsla = d.tokens[TSLA];
        uint256 sipNet = 100 * U - (100 * U * 15) / 10_000;
        uint256 minOut = d.priceGuard.minOut(tsla, sipNet, 50);
        vm.prank(alice);
        d.payroll.claimWithSip(runId, alice, tsla, 2000, minOut);
        assertEq(IERC20(address(d.usdg)).balanceOf(alice), 400 * U, "80% paid out, never charged");
        assertGe(EmployeeVault(d.factory.vaultOf(alice)).idleOf(tsla), minOut);
    }

    // ------------------------------------------------------------------ JSON shape

    /// Every key of deployments/robinhood.template.json (the key shape web/lib/deployments/robinhood.json uses) is in
    /// the testnet record: the network-wide keys as they are, the per-asset keys for every test asset.
    function test_json_sameKeyShapeAsWebRecord() public {
        string memory json = script.toJson(d, c);
        string memory tpl = vm.readFile("deployments/robinhood.template.json");
        string[] memory mainSymbols = vm.parseJsonStringArray(tpl, ".assetSymbols");
        string[] memory tplKeys = vm.parseJsonKeys(tpl, "$");
        string[] memory testSymbols = vm.parseJsonStringArray(json, ".assetSymbols");
        assertEq(testSymbols.length, 10);
        assertTrue(vm.parseJsonBool(json, ".testnet"));
        assertEq(vm.parseJsonUint(json, ".chainId"), 46630);
        assertEq(vm.parseJsonAddress(json, ".faucet"), address(d.usdg));
        assertEq(vm.parseJsonUint(json, ".faucetAmount"), 1_000 * U);
        assertEq(vm.parseJsonAddress(json, ".usdg"), address(d.usdg));
        assertEq(vm.parseJsonAddress(json, ".swapAdapter"), address(d.venue));
        assertEq(vm.parseJsonAddress(json, ".tAAPL"), d.tokens[AAPL]);
        assertEq(vm.parseJsonAddress(json, ".sellRouter"), address(d.sellRouter));
        assertEq(testSymbols[AAPL], "tAAPL");

        for (uint256 i; i < tplKeys.length; ++i) {
            string memory key = tplKeys[i];
            string memory suffix;
            bool perAsset;
            for (uint256 j; j < mainSymbols.length; ++j) {
                (bool isPrefix, string memory rest) = _stripPrefix(key, mainSymbols[j]);
                // "SPY" must not swallow "SPYFeed" of another symbol: the rest must be "" or a known suffix.
                if (isPrefix && _isAssetSuffix(rest)) {
                    perAsset = true;
                    suffix = rest;
                    break;
                }
            }
            if (!perAsset) {
                assertTrue(vm.keyExistsJson(json, string.concat(".", key)), string.concat("missing key ", key));
                continue;
            }
            for (uint256 j; j < testSymbols.length; ++j) {
                string memory want = string.concat(".", testSymbols[j], suffix);
                assertTrue(vm.keyExistsJson(json, want), string.concat("missing key ", want));
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    function _fund(address who) internal {
        vm.prank(who);
        d.usdg.faucet();
    }

    function _stripPrefix(string memory s, string memory p) internal pure returns (bool, string memory) {
        bytes memory sb = bytes(s);
        bytes memory pb = bytes(p);
        if (sb.length < pb.length) return (false, "");
        for (uint256 i; i < pb.length; ++i) {
            if (sb[i] != pb[i]) return (false, "");
        }
        bytes memory rest = new bytes(sb.length - pb.length);
        for (uint256 i; i < rest.length; ++i) {
            rest[i] = sb[pb.length + i];
        }
        return (true, string(rest));
    }

    function _isAssetSuffix(string memory r) internal pure returns (bool) {
        bytes32 h = keccak256(bytes(r));
        return h == keccak256("") || h == keccak256("Feed") || h == keccak256("Pool") || h == keccak256("PoolFee")
            || h == keccak256("Oracle") || h == keccak256("LendingAdapter") || h == keccak256("MarketId")
            || h == keccak256("Lltv") || h == keccak256("MaxPriceAge");
    }
}
