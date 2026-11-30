// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {RobinhoodForkBase} from "./RobinhoodForkBase.sol";
import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";
import {EmployeeVault} from "../../src/EmployeeVault.sol";
import {SipRouter} from "../../src/SipRouter.sol";
import {MorphoLendingAdapter} from "../../src/adapters/MorphoLendingAdapter.sol";
import {PriceGuard} from "../../src/PriceGuard.sol";

interface IStockTokenControls {
    function tokenPaused() external view returns (bool);
    function oraclePaused() external view returns (bool);
}

interface IStockRegistryControls {
    function paused() external view returns (bool);
    function isBlocked(address account) external view returns (bool);
}

/// @notice Runs the REAL Robinhood deployment logic on a fork of Robinhood Chain mainnet, then uses what it
/// deployed: a small real buy and withdrawal of every SIP asset, recurring buys by the keeper (refused for
/// strangers and on stale prices), collateral and a small loan on every usable Morpho market, and idle
/// USDG in the real Steakhouse vault.
///
/// Run with:  $env:FOUNDRY_PROFILE="fork"; forge test --match-contract DeployRobinhoodFork -vv
contract DeployRobinhoodForkTest is RobinhoodForkBase {
    DeployRobinhood.Deployed internal d;

    address internal treasury = makeAddr("treasury");
    address internal alice = makeAddr("alice");
    address internal attacker = makeAddr("attacker");
    address internal keeper = makeAddr("keeper");

    function setUp() public {
        _fork();
        d = script.deploy(_config(treasury, 15, keeper));
        _fund(alice, 10_000 * U);
        vm.prank(alice);
        USDG.approve(address(d.router), type(uint256).max);
    }

    function test_fork_deploy_wiring() public view {
        assertEq(cfg.length, 22);
        assertEq(d.factory.stockCount(), cfg.length);
        assertEq(d.factory.borrowFeeBps(), 10);
        assertEq(d.factory.earnFeeBps(), 10);
        assertEq(d.factory.feeRecipient(), treasury);
        assertEq(d.factory.yieldAdapter(), address(d.yieldAdapter));
        assertEq(address(d.yieldAdapter.yieldVault()), address(script.YIELD_VAULT()));
        assertEq(d.yieldAdapter.asset(), address(USDG));
        assertEq(d.router.sipFeeBps(), 15);
        assertEq(d.router.keeper(), keeper);
        assertEq(address(d.router.priceGuard()), address(d.priceGuard));
        assertEq(address(d.payroll.priceGuard()), address(d.priceGuard));
        assertEq(address(d.priceGuard.priceAdapter()), address(d.priceAdapter));
        assertEq(d.priceGuard.sequencerUptimeFeed(), address(0), "no sequencer feed on Robinhood Chain");
        assertEq(d.payroll.sipFeeBps(), 15);
        assertEq(d.payroll.minScheduleInterval(), 1 days);
        assertEq(address(d.giftBox.priceGuard()), address(d.priceGuard));
        assertEq(d.router.keeperMaxSlippageBps(), 100);
        assertEq(address(d.swapAdapter.usdc()), address(USDG));
        assertEq(d.swapAdapter.factory(), script.UNISWAP_V3_FACTORY());
        uint256 borrowable;
        for (uint256 i; i < cfg.length; ++i) {
            string memory s = cfg[i].symbol;
            assertTrue(d.factory.isSupported(cfg[i].token), s);
            assertEq(d.swapAdapter.poolOf(cfg[i].token), cfg[i].pool, s);
            assertEq(d.swapAdapter.feeOf(cfg[i].token), cfg[i].fee, s);
            assertEq(d.priceAdapter.feedOf(cfg[i].token), cfg[i].feed, s);
            assertEq(d.router.maxPriceAgeOf(cfg[i].token), 26 hours, s);
            assertEq(d.priceGuard.poolFeeOf(cfg[i].token), cfg[i].fee, s);
            assertTrue(d.priceGuard.hasOraclePauseFlag(cfg[i].token), s);
            assertFalse(d.priceGuard.isOraclePaused(cfg[i].token), s);
            assertEq(d.factory.lendingAdapterOf(cfg[i].token), d.lendingAdapters[i], s);
            assertEq(cfg[i].marketId == bytes32(0), d.lendingAdapters[i] == address(0), s);
            if (d.lendingAdapters[i] != address(0)) {
                borrowable++;
                assertEq(MorphoLendingAdapter(d.lendingAdapters[i]).marketId(), cfg[i].marketId, s);
            }
        }
        assertEq(borrowable, 5, "NVDA, SPY, SPCX, GOOGL, AAPL");
    }

    /// Every SIP asset: real price, a 20 USDG one-time buy on its real Uniswap v3 pool, the fill within 5% of
    /// the oracle price, then withdrawn to the owner. Also proves the issuer controls let the vault receive
    /// and send each token today (not paused, vault not blocked).
    function test_fork_everyAsset_buy_price_withdraw() public {
        uint256 amount = 20 * U;
        EmployeeVault vault = EmployeeVault(d.factory.createVault(alice));
        IStockRegistryControls registry = IStockRegistryControls(script.STOCK_TOKEN_REGISTRY());
        assertFalse(registry.paused(), "stock tokens globally paused");
        assertFalse(registry.isBlocked(address(vault)), "vault blocked by the issuer");
        assertFalse(registry.isBlocked(address(d.swapAdapter)), "swap adapter blocked by the issuer");
        for (uint256 i; i < cfg.length; ++i) {
            string memory s = cfg[i].symbol;
            address token = cfg[i].token;
            assertFalse(IStockTokenControls(token).tokenPaused(), string.concat(s, ": token paused"));
            (uint256 price, uint8 dec, uint256 updatedAt) = d.priceAdapter.getPrice(token);
            assertGt(price, 0, s);
            uint256 fair = d.router.quoteAtOracle(token, amount);
            vm.prank(alice);
            uint256 got = d.router.invest(token, amount, (fair * 90) / 100);
            assertEq(vault.idleOf(token), got, s);
            int256 diffBps = (int256(got) - int256(fair)) * 10_000 / int256(fair);
            emit log_named_string("asset", s);
            emit log_named_decimal_uint("  feed price (USD)", price, dec);
            emit log_named_uint("  price age (hours)", (block.timestamp - updatedAt) / 1 hours);
            emit log_named_int("  fill vs oracle (bps)", diffBps);
            assertGe(got, (fair * 95) / 100, string.concat(s, ": fill more than 5% below the oracle price"));
            assertLe(got, (fair * 105) / 100, string.concat(s, ": fill more than 5% above the oracle price (wrong feed?)"));

            vm.prank(attacker);
            vm.expectRevert(EmployeeVault.NotOwner.selector);
            vault.withdraw(token, got, attacker);

            uint256 before = IERC20(token).balanceOf(alice);
            vm.prank(alice);
            vault.withdraw(token, got, alice);
            assertEq(IERC20(token).balanceOf(alice) - before, got, string.concat(s, ": withdrawal blocked"));
            assertEq(IERC20(token).balanceOf(address(d.swapAdapter)), 0, s);
            assertEq(IERC20(token).balanceOf(address(d.router)), 0, s);
        }
        assertEq(USDG.balanceOf(address(d.swapAdapter)), 0);
        assertEq(USDG.balanceOf(address(d.router)), 0);
        assertEq(USDG.balanceOf(treasury), 0, "one-time buys are free");
    }

    /// Recurring buys, run by the keeper: refused for a stranger (NotExecutor), refused on a price older than
    /// 26 hours, and filled on a fresh price (the pool's own price with a fresh timestamp, so it runs on weekends
    /// within the keeper's 1% cap).
    /// AAPL's pool has USDG as token0, SPY's has USDG as token1: both swap directions are covered.
    function test_fork_recurringBuy_keeperOnly_staleRefused_freshRuns() public {
        string[2] memory syms = ["AAPL", "SPY"];
        uint256 fees;
        for (uint256 k; k < syms.length; ++k) {
            DeployRobinhood.AssetCfg memory a = cfg[_idx(syms[k])];
            vm.prank(alice);
            // 10% plan slippage: on a weekend the pool trades away from Friday's frozen feed.
            d.router.setPlan(a.token, uint96(50 * U), 7 days, 1000, 0, 52);

            _freshFeed(a.feed);
            vm.prank(attacker);
            vm.expectRevert(SipRouter.NotExecutor.selector);
            d.router.executePlan(alice, a.token);

            uint256 stale = _staleFeed(a.feed, 27 hours);
            vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, a.token, stale));
            vm.prank(keeper);
            d.router.executePlan(alice, a.token);

            _feedAtPool(a);
            vm.prank(keeper);
            uint256 got = d.router.executePlan(alice, a.token);
            vm.clearMockedCalls();
            assertGt(got, 0, a.symbol);
            fees += (50 * U * 15) / 10_000;
            assertEq(USDG.balanceOf(treasury), fees, "0.15% SIP fee on the recurring buy");
            assertEq(EmployeeVault(d.factory.vaultOf(alice)).idleOf(a.token), got, a.symbol);
            (,,,,, uint16 buysLeft, uint32 runsDone,) = d.router.planOf(alice, a.token);
            assertEq(buysLeft, 51, a.symbol);
            assertEq(runsDone, 1, a.symbol);
        }
    }

    /// Every usable Morpho market: lock a buy as collateral and unlock it, then borrow a little against it,
    /// repay in full and withdraw the token to the owner.
    function test_fork_everyUsableMarket_collateral_borrow_repay() public {
        EmployeeVault vault = EmployeeVault(d.factory.createVault(alice));
        vm.prank(alice);
        USDG.approve(address(vault), type(uint256).max);
        for (uint256 i; i < cfg.length; ++i) {
            if (d.lendingAdapters[i] == address(0)) continue;
            string memory s = cfg[i].symbol;
            address token = cfg[i].token;
            vm.startPrank(alice);
            uint256 got = d.router.invest(token, 200 * U, 0);
            vault.addCollateral(token, got);
            assertEq(vault.collateralOf(token), got, s);
            assertEq(vault.idleOf(token), 0, s);
            assertGt(vault.borrowLimit(token), 0, s);
            vault.removeCollateral(token, got);
            assertEq(vault.collateralOf(token), 0, s);
            assertEq(vault.idleOf(token), got, s);

            uint256 cashBefore = USDG.balanceOf(alice);
            vault.borrow(token, got, 20 * U, alice);
            assertEq(USDG.balanceOf(alice) - cashBefore, 20 * U, s);
            assertEq(vault.collateralOf(token), got, s);
            assertGt(vault.healthFactor(token), 2e18, s);
            assertGe(vault.debtOf(token), 20 * U - 1, s);
            vault.repay(token, type(uint256).max);
            assertEq(vault.debtOf(token), 0, s);
            uint256 before = IERC20(token).balanceOf(alice);
            vault.withdraw(token, got, alice);
            vm.stopPrank();
            assertEq(IERC20(token).balanceOf(alice) - before, got, s);
            assertEq(vault.collateralOf(token), 0, s);
        }
    }

    /// The market oracles price the token from the same Chainlink feed SaveEZ uses: they agree within 0.5%.
    function test_fork_marketOracles_matchFeeds() public view {
        for (uint256 i; i < cfg.length; ++i) {
            if (d.lendingAdapters[i] == address(0)) continue;
            MorphoLendingAdapter a = MorphoLendingAdapter(d.lendingAdapters[i]);
            (uint256 price, uint8 dec,) = d.priceAdapter.getPrice(cfg[i].token);
            // Oracle: USDG units per token unit * 1e36. Feed: USD per whole token * 10^dec, USDG = 1 USD.
            uint256 fromFeed = (price * 1e36 * 1e6) / (10 ** dec) / 1e18;
            assertApproxEqRel(a.oraclePrice(), fromFeed, 0.005e18, cfg[i].symbol);
        }
    }

    /// Idle USDG in the person's own vault earns in the real Steakhouse vault and comes back out.
    function test_fork_idleUsdg_earnsInSteakhouseVault() public {
        EmployeeVault vault = EmployeeVault(d.factory.createVault(alice));
        vm.startPrank(alice);
        USDG.transfer(address(vault), 100 * U);
        vault.earn(100 * U);
        vm.stopPrank();
        uint256 start = vault.earningBalance();
        assertApproxEqAbs(start, 100 * U, 2);
        IERC4626 steak = script.YIELD_VAULT();
        assertGt(steak.balanceOf(address(vault)), 0, "the vault itself holds the shares");
        vm.warp(block.timestamp + 30 days);
        assertGe(vault.earningBalance(), start);
        uint256 before = USDG.balanceOf(alice);
        vm.prank(alice);
        uint256 out = vault.stopEarning(type(uint256).max, alice);
        assertGe(out, 100 * U - 2);
        assertEq(USDG.balanceOf(alice) - before, out);
        assertEq(steak.balanceOf(address(vault)), 0);
    }

    function test_fork_deploy_refusesBadConfig() public {
        vm.expectRevert(bytes("fee above 20 bps"));
        script.deploy(_config(treasury, 21, keeper));
        vm.expectRevert(bytes("fee recipient required"));
        script.deploy(_config(address(0), 15, keeper));
        vm.expectRevert(bytes("keeper required"));
        script.deploy(_config(treasury, 15, address(0)));
        vm.expectRevert(bytes("keeper must not be the fee recipient"));
        script.deploy(_config(keeper, 15, keeper));
        DeployRobinhood.Config memory c = _config(treasury, 15, keeper);
        c.maxPriceAge = 5 minutes;
        vm.expectRevert(bytes("price age must be between 10 minutes and 26 hours"));
        script.deploy(c);
        c.maxPriceAge = 27 hours; // D-C-08: Friday's price must not guard buys all weekend
        vm.expectRevert(bytes("price age must be between 10 minutes and 26 hours"));
        script.deploy(c);
        c = _config(treasury, 15, keeper);
        c.keeperMaxSlippageBps = 1000;
        vm.expectRevert(bytes("keeper max slippage must be between 25 and 300 bps"));
        script.deploy(c);
    }

    function test_fork_run_refusesOtherChains() public {
        vm.chainId(46630); // Robinhood testnet
        vm.expectRevert(bytes("SaveEZ deploy: Robinhood Chain (4663) only"));
        script.run();
        vm.expectRevert(bytes("SaveEZ deploy: Robinhood Chain (4663) only"));
        script.deploy(_config(treasury, 15, keeper));
    }

    /// run()'s checks, tested as a pure function so no test changes the shared environment.
    function test_fork_runChecks() public {
        string memory ok = "I understand this costs real money";
        DeployRobinhood.Config memory c = _config(treasury, 15, keeper);
        vm.expectRevert(bytes("SaveEZ deploy: Robinhood Chain (4663) only"));
        script.checkRunConfig(8453, ok, c);
        vm.expectRevert(bytes("Set CONFIRM_MAINNET=\"I understand this costs real money\" to deploy to Robinhood Chain"));
        script.checkRunConfig(4663, "yes", c);
        c.feeRecipient = address(0);
        vm.expectRevert(bytes("Set FEE_RECIPIENT (the wallet that receives SaveEZ fees)"));
        script.checkRunConfig(4663, ok, c);
        c = _config(treasury, 15, address(0));
        vm.expectRevert(bytes("Set KEEPER_ADDRESS (the SaveEZ keeper bot wallet)"));
        script.checkRunConfig(4663, ok, c);
        c = _config(keeper, 15, keeper);
        vm.expectRevert(bytes("KEEPER_ADDRESS must be its own wallet, not the fee recipient"));
        script.checkRunConfig(4663, ok, c);
        script.checkRunConfig(4663, ok, _config(treasury, 15, keeper));
        vm.expectRevert(bytes("KEEPER_ADDRESS must be its own wallet, not the deployer"));
        script.checkRoles(keeper, _config(treasury, 15, keeper));
        script.checkRoles(address(this), _config(treasury, 15, keeper));
        assertEq(script.priceAge(26 hours), 26 hours);
        vm.expectRevert(bytes("price age must be between 10 minutes and 26 hours"));
        script.priceAge(uint256(type(uint32).max) + 26 hours);
        assertEq(script.bps(20), 20);
        vm.expectRevert(bytes("fee above 20 bps (0.2%)"));
        script.bps(65551);
    }

    function test_fork_json_hasEveryKey_andMatchesTheTemplate() public {
        string memory json = script.toJson(d, address(this), _config(treasury, 15, keeper));
        assertEq(vm.parseJsonUint(json, ".chainId"), 4663);
        assertEq(vm.parseJsonAddress(json, ".usdg"), address(USDG));
        assertEq(vm.parseJsonAddress(json, ".usdc"), address(USDG));
        assertEq(vm.parseJsonAddress(json, ".priceGuard"), address(d.priceGuard));
        assertEq(vm.parseJsonAddress(json, ".keeper"), keeper);
        assertEq(vm.parseJsonAddress(json, ".sipRouter"), address(d.router));
        assertEq(vm.parseJsonAddress(json, ".payroll"), address(d.payroll));
        assertEq(vm.parseJsonAddress(json, ".vaultFactory"), address(d.factory));
        assertEq(vm.parseJsonAddress(json, ".giftBox"), address(d.giftBox));
        assertEq(vm.parseJsonAddress(json, ".swapAdapter"), address(d.swapAdapter));
        assertEq(vm.parseJsonAddress(json, ".sequencerUptimeFeed"), address(0));
        assertEq(vm.parseJsonUint(json, ".maxPriceAge"), 26 hours);
        assertEq(vm.parseJsonUint(json, ".sipFeeBps"), 15);
        assertEq(vm.parseJsonAddress(json, ".AAPLLendingAdapter"), d.lendingAdapters[_idx("AAPL")]);
        assertEq(vm.parseJsonAddress(json, ".TSLALendingAdapter"), address(0));

        // The pre-deployment template the web engineer copies has the same keys and the same asset data.
        string memory tpl = vm.readFile("deployments/robinhood.template.json");
        string[] memory keys = vm.parseJsonKeys(json, "$");
        string[] memory tplKeys = vm.parseJsonKeys(tpl, "$");
        assertEq(keys.length, tplKeys.length, "template key count");
        for (uint256 i; i < keys.length; ++i) {
            assertTrue(vm.keyExistsJson(tpl, string.concat(".", keys[i])), string.concat("template misses ", keys[i]));
        }
        string[] memory syms = vm.parseJsonStringArray(tpl, ".assetSymbols");
        assertEq(syms.length, cfg.length);
        for (uint256 i; i < cfg.length; ++i) {
            string memory s = cfg[i].symbol;
            assertEq(syms[i], s);
            assertEq(vm.parseJsonAddress(tpl, string.concat(".", s)), cfg[i].token, s);
            assertEq(vm.parseJsonAddress(tpl, string.concat(".", s, "Feed")), cfg[i].feed, s);
            assertEq(vm.parseJsonAddress(tpl, string.concat(".", s, "Pool")), cfg[i].pool, s);
            assertEq(vm.parseJsonUint(tpl, string.concat(".", s, "PoolFee")), cfg[i].fee, s);
            assertEq(vm.parseJsonBytes32(tpl, string.concat(".", s, "MarketId")), cfg[i].marketId, s);
            assertEq(vm.parseJsonAddress(tpl, string.concat(".", s, "Oracle")), cfg[i].oracle, s);
            assertEq(vm.parseJsonUint(tpl, string.concat(".", s, "Lltv")), cfg[i].lltv, s);
        }
    }
}
