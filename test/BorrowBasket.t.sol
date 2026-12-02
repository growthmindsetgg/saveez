// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BaseTest} from "./Base.t.sol";
import {EmployeeVault} from "../src/EmployeeVault.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {MorphoLendingAdapter} from "../src/adapters/MorphoLendingAdapter.sol";
import {FeedOracle, IAggregatorV3} from "../src/adapters/ChainlinkPriceAdapter.sol";
import {IMorphoOracle, MarketParams} from "../src/interfaces/IMorpho.sol";
import {MockStockToken, MockPriceFeed} from "../src/mocks/Mocks.sol";

/// Borrowing against total collateral (docs/BORROW-BASKET.md, section 4.1). Morpho markets are isolated (one
/// collateral each), so the web app turns one borrow into several per-market loans inside ONE EmployeeVault
/// `multicall`, using only existing vault functions. These tests pin the contract behaviour the app relies on:
/// atomic batches, independent per-market health, repay that never needs a price, the "repay then unlock" way
/// out of a paused market, per-market borrow fees, the vault cap that web/lib/withdraw-limit.ts mirrors, and
/// rebalancing (borrow on strong legs, repay the weak leg) in one batch.
///
/// Fixtures: the real Morpho Blue and AdaptiveCurveIrm bytecode from BaseTest, three borrowable markets
/// (stock 8 decimals at $350, LLTV 62.5%; eth 18 decimals at $3,500, LLTV 86%; spy 18 decimals at $600,
/// LLTV 86%), one invest-only asset, and a factory with the 10 bps yearly borrow fee paid to `treasury`.
contract BorrowBasketTest is BaseTest {
    uint256 internal constant WAD = 1e18;
    uint256 internal constant YEAR = 365 days;
    uint16 internal constant BORROW_FEE_BPS = 10;
    /// web/lib/withdraw-limit.ts WITHDRAW_MARGIN_BPS and web/lib/basket.ts HEADROOM_BPS.
    uint256 internal constant MARGIN_BPS = 100;
    uint256 internal constant CENT = 10_000;

    address internal treasury = makeAddr("treasury");
    MockStockToken internal spy;
    MockPriceFeed internal spyFeed;
    MarketParams internal spyParams;
    MorphoLendingAdapter internal spyAdapter;
    MockStockToken internal tsla; // invest only, no lending market
    VaultFactory internal bf;
    EmployeeVault internal vault;

    function setUp() public override {
        super.setUp();
        vm.startPrank(deployer);
        spy = new MockStockToken("Mock SPY", "mSPY", 18, demoAdmin);
        spyFeed = new MockPriceFeed(600e8, demoAdmin);
        tsla = new MockStockToken("Mock Tesla", "mTSLA", 18, demoAdmin);
        spyParams = MarketParams(
            address(usdc), address(spy), address(new FeedOracle(IAggregatorV3(address(spyFeed)), address(spy), address(usdc))), IRM, ETH_LLTV
        );
        morpho.createMarket(spyParams);
        spyAdapter = new MorphoLendingAdapter(morpho, spyParams);

        address[] memory tokens = new address[](4);
        address[] memory adapters = new address[](4);
        (tokens[0], tokens[1], tokens[2], tokens[3]) = (address(stock), address(eth), address(spy), address(tsla));
        (adapters[0], adapters[1], adapters[2]) = (address(adapter), address(ethAdapter), address(spyAdapter));
        bf = new VaultFactory(tokens, adapters, address(0), treasury, BORROW_FEE_BPS, 0);
        vm.stopPrank();

        usdc.mint(lender, 1_000_000 * U);
        vm.prank(lender);
        morpho.supply(spyParams, 1_000_000 * U, 0, lender, "");

        vault = EmployeeVault(bf.createVault(alice));
        vm.startPrank(demoAdmin);
        stock.mint(alice, 4 * S);
        eth.mint(alice, 2e18);
        spy.mint(alice, 4e18);
        tsla.mint(alice, 1e18);
        vm.stopPrank();
        vm.startPrank(alice);
        stock.approve(address(vault), type(uint256).max);
        eth.approve(address(vault), type(uint256).max);
        spy.approve(address(vault), type(uint256).max);
        tsla.approve(address(vault), type(uint256).max);
        usdc.approve(address(vault), type(uint256).max);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ helpers

    function _batch(bytes[] memory calls) internal {
        vm.prank(alice);
        vault.multicall(calls);
    }

    function _lock(address token, uint256 amount) internal {
        vm.startPrank(alice);
        vault.depositStock(token, amount);
        vault.addCollateral(token, amount);
        vm.stopPrank();
    }

    function _borrow(address token, uint256 amount) internal {
        vm.prank(alice);
        vault.borrow(token, 0, amount, aliceBank);
    }

    /// The market's oracle refuses to price (Robinhood's oraclePaused flag or a custom oracle past its age limit
    /// make the real SPCX, GOOGL and AAPL oracles revert). MockPriceFeed cannot return 0, so mock the revert.
    function _refusePrice(address marketOracle) internal {
        vm.mockCallRevert(marketOracle, abi.encodeWithSelector(IMorphoOracle.price.selector), bytes("price refused"));
    }

    function _borrowCall(address token, uint256 amount, address to) internal pure returns (bytes memory) {
        return abi.encodeCall(EmployeeVault.borrow, (token, 0, amount, to));
    }

    function _repayCall(address token, uint256 amount) internal pure returns (bytes memory) {
        return abi.encodeCall(EmployeeVault.repay, (token, amount));
    }

    function _two(bytes memory a, bytes memory b) internal pure returns (bytes[] memory c) {
        c = new bytes[](2);
        (c[0], c[1]) = (a, b);
    }

    function _three(bytes memory a, bytes memory b, bytes memory x) internal pure returns (bytes[] memory c) {
        c = new bytes[](3);
        (c[0], c[1], c[2]) = (a, b, x);
    }

    /// Port of web/lib/withdraw-limit.ts `withdrawLimit` (pure, same integer maths). Returns what can come out of
    /// the collateral and what must stay; `unknown` mirrors `limitUnknown` (loan open, limit not known).
    function _withdrawLimit(uint256 collateral, uint256 debt, uint256 fee, uint256 maxDebt, uint256 capBps)
        internal
        pure
        returns (uint256 unlockable, uint256 stays, bool unknown)
    {
        if (debt == 0 || collateral == 0) return (collateral, 0, false);
        if (maxDebt == 0 || capBps == 0) return (0, collateral, true);
        uint256 num = collateral * (debt + fee) * (10_000 + MARGIN_BPS);
        uint256 den = maxDebt * capBps;
        uint256 minLocked = (num + den - 1) / den;
        stays = minLocked >= collateral ? collateral : minLocked;
        unlockable = collateral - stays;
    }

    /// The cap boundary itself (no margin, no fee): the least collateral _checkCap accepts with this debt.
    function _minLockedNoMargin(uint256 collateral, uint256 debt, uint256 maxDebt, uint256 capBps) internal pure returns (uint256) {
        uint256 num = collateral * debt * 10_000;
        uint256 den = maxDebt * capBps;
        return (num + den - 1) / den;
    }

    // ------------------------------------------------- 1. atomic lock and borrow

    function _lockTwoAndBorrowCalls(uint256 stockBorrow, uint256 ethBorrow) internal view returns (bytes[] memory calls) {
        calls = new bytes[](6);
        calls[0] = abi.encodeCall(EmployeeVault.depositStock, (address(stock), 2 * S));
        calls[1] = abi.encodeCall(EmployeeVault.depositStock, (address(eth), 1e18));
        calls[2] = abi.encodeCall(EmployeeVault.addCollateral, (address(stock), 2 * S));
        calls[3] = abi.encodeCall(EmployeeVault.addCollateral, (address(eth), 1e18));
        calls[4] = _borrowCall(address(stock), stockBorrow, alice);
        calls[5] = _borrowCall(address(eth), ethBorrow, alice);
    }

    /// Idle stock of a third (borrowable) asset and of an invest-only asset sits in the vault the whole time.
    function _idleBystanders() internal {
        vm.startPrank(alice);
        vault.depositStock(address(spy), 1e18);
        vault.depositStock(address(tsla), 1e18);
        vm.stopPrank();
    }

    function test_lockTwoAssets_borrowOnBoth_oneBatch_neverLocksUnchosenStock() public {
        _idleBystanders();
        uint256 before = usdc.balanceOf(alice);
        _batch(_lockTwoAndBorrowCalls(150 * U, 1000 * U));

        assertEq(vault.collateralOf(address(stock)), 2 * S);
        assertEq(vault.collateralOf(address(eth)), 1e18);
        assertApproxEqAbs(vault.debtOf(address(stock)), 150 * U, 1, "Morpho rounds the debt up by at most 1 unit");
        assertApproxEqAbs(vault.debtOf(address(eth)), 1000 * U, 1);
        assertEq(usdc.balanceOf(alice) - before, 1150 * U, "both loans paid to the owner's wallet");
        // Stock the person did not choose stays free: never locked automatically.
        assertEq(vault.collateralOf(address(spy)), 0, "unchosen borrowable asset not locked");
        assertEq(vault.idleOf(address(spy)), 1e18);
        assertEq(vault.idleOf(address(tsla)), 1e18, "invest-only asset untouched");
    }

    function test_oneLegOverItsCap_undoesTheWholeBatch() public {
        _idleBystanders();
        // 2 shares at $350 x 62.5% x 50% = $218.75 cap on the stock leg; $220 is over it.
        vm.prank(alice);
        vm.expectPartialRevert(EmployeeVault.BorrowCapExceeded.selector);
        vault.multicall(_lockTwoAndBorrowCalls(220 * U, 1000 * U));
        _assertNothingHappened();
    }

    function test_oneLegWhoseOracleRefuses_undoesTheWholeBatch() public {
        _idleBystanders();
        _refusePrice(ethParams.oracle);
        vm.prank(alice);
        vm.expectRevert(bytes("price refused"));
        vault.multicall(_lockTwoAndBorrowCalls(150 * U, 1000 * U));
        _assertNothingHappened();
    }

    function _assertNothingHappened() internal view {
        assertEq(vault.collateralOf(address(stock)), 0, "no lock");
        assertEq(vault.collateralOf(address(eth)), 0, "no lock");
        assertEq(vault.debtOf(address(stock)), 0, "no loan on the good leg either");
        assertEq(vault.debtOf(address(eth)), 0);
        assertEq(usdc.balanceOf(alice), 0, "no USDG paid out");
        assertEq(stock.balanceOf(alice), 4 * S, "wallet kept its stock");
        assertEq(eth.balanceOf(alice), 2e18, "wallet kept its eth");
        assertEq(vault.idleOf(address(spy)), 1e18);
    }

    /// The app drops a leg whose price is refused (basket.ts `usable: false`). Without it the batch goes through,
    /// and even locking on the refused leg works: only borrowing (and unlocking with a loan) needs the price.
    function test_batchWithoutTheRefusedLeg_succeeds_andLockingThereStillWorks() public {
        _refusePrice(ethParams.oracle);
        bytes[] memory calls = new bytes[](5);
        calls[0] = abi.encodeCall(EmployeeVault.depositStock, (address(stock), 2 * S));
        calls[1] = abi.encodeCall(EmployeeVault.depositStock, (address(eth), 1e18));
        calls[2] = abi.encodeCall(EmployeeVault.addCollateral, (address(stock), 2 * S));
        calls[3] = abi.encodeCall(EmployeeVault.addCollateral, (address(eth), 1e18));
        calls[4] = _borrowCall(address(stock), 150 * U, alice);
        _batch(calls);
        assertApproxEqAbs(vault.debtOf(address(stock)), 150 * U, 1);
        assertEq(vault.collateralOf(address(eth)), 1e18);
        assertEq(vault.debtOf(address(eth)), 0);
    }

    function test_lockAndBorrow_withCollateralToAdd_form_isAlsoAtomic() public {
        _idleBystanders();
        bytes[] memory calls = new bytes[](3);
        calls[0] = abi.encodeCall(EmployeeVault.depositStock, (address(stock), 1 * S));
        calls[1] = abi.encodeCall(EmployeeVault.borrow, (address(stock), 1 * S, 100 * U, alice));
        calls[2] = abi.encodeCall(EmployeeVault.borrow, (address(eth), 1e18, 10 * U, alice)); // no eth in the vault
        vm.prank(alice);
        vm.expectRevert();
        vault.multicall(calls);
        assertEq(vault.collateralOf(address(stock)), 0);
        assertEq(vault.debtOf(address(stock)), 0);
        assertEq(stock.balanceOf(alice), 4 * S);
    }

    // ------------------------------------------------- 2. borrow split, headroom and the High level

    /// web/lib/basket.ts splitBorrow: each leg ends at the same share of its safe limit (99% of its cap, less a
    /// cent). With no debt yet, part_i = safe_i x amount / sum(safe), rounding dust to the largest leg.
    function test_borrowAcrossThreeMarkets_equalShareOfCap() public {
        _lock(address(stock), 2 * S);
        _lock(address(eth), 1e18);
        _lock(address(spy), 2e18);
        address[3] memory legs = [address(stock), address(eth), address(spy)];
        uint256[3] memory safe;
        uint256 sum;
        for (uint256 i; i < 3; ++i) {
            safe[i] = (vault.borrowLimit(legs[i]) * (10_000 - MARGIN_BPS)) / 10_000 - CENT;
            sum += safe[i];
        }
        uint256 amount = 1000 * U;
        uint256[3] memory part;
        uint256 given;
        for (uint256 i; i < 3; ++i) {
            part[i] = (safe[i] * amount) / sum;
            given += part[i];
        }
        part[1] += amount - given; // eth has the most room
        _batch(_three(_borrowCall(legs[0], part[0], alice), _borrowCall(legs[1], part[1], alice), _borrowCall(legs[2], part[2], alice)));

        assertEq(usdc.balanceOf(alice), amount, "parts add up exactly to the amount");
        uint256 r0 = (vault.debtOf(legs[0]) * WAD) / safe[0];
        for (uint256 i = 1; i < 3; ++i) {
            uint256 r = (vault.debtOf(legs[i]) * WAD) / safe[i];
            assertApproxEqRel(r, r0, 1e12, "every leg at the same share of its safe limit (1e-6)");
            assertLe(vault.debtOf(legs[i]), vault.borrowLimit(legs[i]));
        }
    }

    /// _checkCap reverts only when debt is ABOVE the limit. A leg filled to its limit drifts over it as interest
    /// builds, and then even one more unit on it undoes a batch that also borrows on a healthy leg.
    function test_legFilledToItsCap_afterInterest_undoesTheWholeBatch() public {
        _lock(address(stock), 2 * S);
        _lock(address(eth), 1e18);
        _borrow(address(eth), 500 * U);
        _borrow(address(stock), vault.borrowLimit(address(stock)) - 1);
        vm.warp(block.timestamp + 1 hours);
        assertGt(vault.debtOf(address(stock)), vault.borrowLimit(address(stock)), "interest pushed it over");
        uint256 ethDebt = vault.debtOf(address(eth));

        vm.prank(alice);
        vm.expectPartialRevert(EmployeeVault.BorrowCapExceeded.selector);
        vault.multicall(_two(_borrowCall(address(eth), 100 * U, alice), _borrowCall(address(stock), 1, alice)));
        assertEq(vault.debtOf(address(eth)), ethDebt, "the healthy leg's borrow was undone too");
    }

    /// With the app's 1% headroom (basket.ts safeLimitOf) the same leg is still under its cap a month later.
    function test_legFilledWithOnePercentHeadroom_staysUnderItsCap() public {
        _lock(address(stock), 2 * S);
        uint256 safe = (vault.borrowLimit(address(stock)) * (10_000 - MARGIN_BPS)) / 10_000 - CENT;
        _borrow(address(stock), safe);
        vm.warp(block.timestamp + 30 days);
        assertLe(vault.debtOf(address(stock)), vault.borrowLimit(address(stock)));
        // A later small borrow on another leg is not blocked by this one.
        _lock(address(eth), 1e18);
        _borrow(address(eth), 10 * U);
    }

    /// The High level (borrow-legs raiseCapCall) raises the vault cap to 65% first, inside the same batch.
    function test_highLevel_raisesTheCapInTheSameBatch() public {
        _lock(address(stock), 2 * S);
        bytes memory big = _borrowCall(address(stock), 250 * U, alice); // over 50% ($218.75), under 65% ($284.37)
        bytes[] memory one = new bytes[](1);
        one[0] = big;
        vm.prank(alice);
        vm.expectPartialRevert(EmployeeVault.BorrowCapExceeded.selector);
        vault.multicall(one);

        _batch(_two(abi.encodeCall(EmployeeVault.setBorrowCapBps, (6500)), big));
        assertEq(vault.borrowCapBps(), 6500);
        assertApproxEqAbs(vault.debtOf(address(stock)), 250 * U, 1);
    }

    // ------------------------------------------------- 3. per-market health is independent

    function test_perMarketHealth_isIndependent() public {
        _lock(address(stock), 2 * S);
        _lock(address(eth), 1e18);
        _borrow(address(stock), 200 * U);
        _borrow(address(eth), 1000 * U);
        uint256 ethHealth = vault.healthFactor(address(eth));
        uint256 ethLimit = vault.borrowLimit(address(eth));

        // The stock price falls: only the stock leg weakens.
        _setPrice(200e8); // stock limit 2 x 200 x 62.5% = $250, health 1.25
        assertApproxEqRel(vault.healthFactor(address(stock)), 1.25e18, 1e15);
        assertEq(vault.healthFactor(address(eth)), ethHealth, "eth leg unchanged");
        assertEq(vault.borrowLimit(address(eth)), ethLimit);

        // The stock leg is over its cap, so it cannot borrow more; the eth leg still can.
        vm.prank(alice);
        vm.expectPartialRevert(EmployeeVault.BorrowCapExceeded.selector);
        vault.borrow(address(stock), 0, 1 * U, alice);
        _borrow(address(eth), 100 * U);

        // Further down the stock leg is liquidatable. Liquidation seizes only stock; the eth loan cannot be touched.
        _setPrice(150e8); // limit $187.50 < $200 debt
        assertLt(vault.healthFactor(address(stock)), 1e18);
        uint256 ethCollateral = vault.collateralOf(address(eth));
        uint256 ethDebt = vault.debtOf(address(eth));
        ethHealth = vault.healthFactor(address(eth));
        usdc.mint(liquidator, 10_000 * U);
        vm.startPrank(liquidator);
        usdc.approve(MORPHO, type(uint256).max);
        vm.expectRevert(); // healthy position
        morpho.liquidate(ethParams, address(vault), 0.01e18, 0, "");
        morpho.liquidate(params, address(vault), S / 2, 0, "");
        vm.stopPrank();
        assertEq(vault.collateralOf(address(stock)), 2 * S - S / 2, "stock collateral seized");
        assertEq(vault.collateralOf(address(eth)), ethCollateral, "eth collateral untouched");
        assertEq(vault.debtOf(address(eth)), ethDebt, "eth loan untouched");
        assertEq(vault.healthFactor(address(eth)), ethHealth);
    }

    // ------------------------------------------------- 4. repay never needs a price (exit)

    function test_repay_neverNeedsAPrice_inEveryMarket() public {
        _lock(address(stock), 2 * S);
        _lock(address(eth), 1e18);
        _lock(address(spy), 2e18);
        _borrow(address(stock), 100 * U);
        _borrow(address(eth), 1000 * U);
        _borrow(address(spy), 200 * U);
        // Stale and refused: a month passes with frozen feeds, then every market oracle refuses to price.
        vm.startPrank(demoAdmin);
        feed.setFrozen(true);
        ethFeed.setFrozen(true);
        spyFeed.setFrozen(true);
        vm.stopPrank();
        vm.warp(block.timestamp + 30 days);
        _refusePrice(address(oracle));
        _refusePrice(ethParams.oracle);
        _refusePrice(spyParams.oracle);
        vm.expectRevert(bytes("price refused"));
        vault.healthFactor(address(stock)); // the price really is refused

        usdc.mint(alice, 1300 * U); // the loans were paid to aliceBank; plus a month of interest and fees
        uint256 stockDebt = vault.debtOf(address(stock));
        _batch(_three(_repayCall(address(stock), 50 * U), _repayCall(address(eth), type(uint256).max), _repayCall(address(spy), type(uint256).max)));
        assertEq(vault.debtOf(address(eth)), 0);
        assertEq(vault.debtOf(address(spy)), 0);
        assertLt(vault.debtOf(address(stock)), stockDebt - 49 * U, "partial repay landed");

        // Anyone may repay, also with the price refused.
        usdc.mint(bob, 100 * U);
        vm.startPrank(bob);
        usdc.approve(address(vault), type(uint256).max);
        vault.repay(address(stock), type(uint256).max);
        vm.stopPrank();
        assertEq(vault.debtOf(address(stock)), 0);
        assertEq(vault.borrowFeeOwed(address(stock)), 0);
    }

    // ------------------------------------------------- 5. unlock with a loan needs the price; repay-then-unlock does not

    function test_removeCollateral_withALoan_revertsWhileTheOracleRefuses_repayThenUnlockInOneBatch() public {
        _lock(address(stock), 2 * S);
        vm.prank(alice);
        vault.depositStock(address(stock), 1 * S); // free stock
        _lock(address(eth), 1e18);
        _borrow(address(stock), 100 * U);
        _borrow(address(eth), 500 * U);
        _refusePrice(address(oracle));

        vm.startPrank(alice);
        vm.expectRevert(bytes("price refused"));
        vault.removeCollateral(address(stock), S / 10);
        vm.expectRevert(bytes("price refused"));
        vault.withdraw(address(stock), S + 1, alice); // one unit past the free stock touches the collateral
        vault.withdraw(address(stock), S, alice); // free stock always comes out
        assertEq(stock.balanceOf(alice), 2 * S);
        // The other market is unaffected.
        vault.removeCollateral(address(eth), 0.1e18);
        vm.stopPrank();

        // The way out: repay that loan in full, then unlock and withdraw everything, in one batch.
        usdc.mint(alice, 200 * U);
        _batch(
            _three(
                _repayCall(address(stock), type(uint256).max),
                abi.encodeCall(EmployeeVault.removeCollateral, (address(stock), 2 * S)),
                abi.encodeCall(EmployeeVault.withdraw, (address(stock), 2 * S, alice))
            )
        );
        assertEq(vault.debtOf(address(stock)), 0);
        assertEq(vault.collateralOf(address(stock)), 0);
        assertEq(stock.balanceOf(alice), 4 * S, "all stock back in the wallet with the price still refused");
        assertGt(vault.debtOf(address(eth)), 0, "the eth loan is left as it was");
    }

    // ------------------------------------------------- 6. borrow fee per market

    function test_borrowFee_accruesPerMarket() public {
        _lock(address(stock), 2 * S);
        _lock(address(eth), 1e18);
        _borrow(address(stock), 200 * U);
        _borrow(address(eth), 1000 * U);
        uint40 t0 = uint40(block.timestamp);
        assertEq(vault.borrowFeeOf(address(stock)), 0, "the first borrow starts the clock");

        vm.warp(block.timestamp + 100 days);
        uint256 dS = vault.debtOf(address(stock));
        uint256 dE = vault.debtOf(address(eth));
        uint256 fS = vault.borrowFeeOf(address(stock));
        uint256 fE = vault.borrowFeeOf(address(eth));
        assertEq(fS, (dS * BORROW_FEE_BPS * 100 days) / (10_000 * YEAR));
        assertEq(fE, (dE * BORROW_FEE_BPS * 100 days) / (10_000 * YEAR));
        assertApproxEqAbs(fS, 54_794, 200, "about $200 x 0.1% x 100/365");
        // Splitting costs the same as one loan of the sum, up to one unit of flooring per leg.
        assertApproxEqAbs(fS + fE, ((dS + dE) * BORROW_FEE_BPS * 100 days) / (10_000 * YEAR), 2);

        // Borrowing more on eth settles eth's fee only. The stock leg's clock and balance are untouched.
        _borrow(address(eth), 100 * U);
        assertEq(vault.borrowFeeOwed(address(eth)), fE);
        assertEq(vault.borrowFeeUpdatedAt(address(eth)), uint40(block.timestamp));
        assertEq(vault.borrowFeeOwed(address(stock)), 0);
        assertEq(vault.borrowFeeUpdatedAt(address(stock)), t0);
        assertEq(vault.borrowFeeOf(address(stock)), fS);

        vm.warp(block.timestamp + 50 days);
        uint256 dE2 = vault.debtOf(address(eth));
        assertEq(vault.borrowFeeOf(address(eth)), fE + (dE2 * BORROW_FEE_BPS * 50 days) / (10_000 * YEAR));
        fS = vault.borrowFeeOf(address(stock));
        fE = vault.borrowFeeOf(address(eth));

        // A part repay on stock pays the stock fee first; eth's fee is not touched.
        uint256 debtBefore = vault.debtOf(address(stock));
        usdc.mint(alice, 10 * U);
        vm.prank(alice);
        vault.repay(address(stock), 10 * U);
        assertEq(usdc.balanceOf(treasury), fS, "treasury got exactly the stock fee");
        assertApproxEqAbs(debtBefore - vault.debtOf(address(stock)), 10 * U - fS, 2, "loan falls by part minus fee");
        assertEq(vault.borrowFeeOwed(address(stock)), 0);
        assertEq(vault.borrowFeeOf(address(eth)), fE);

        // Repay all on eth: the treasury gets the eth fee too.
        usdc.mint(alice, 2000 * U);
        vm.prank(alice);
        vault.repay(address(eth), type(uint256).max);
        assertEq(usdc.balanceOf(treasury), fS + fE);
        assertEq(vault.borrowFeeOwed(address(eth)), 0);
    }

    /// web/lib/basket.ts splitRepay / loanReduction: each leg's fee is paid first, so the loan falls by part - fee.
    /// A part smaller than the fee only pays fee.
    function test_repaySplit_feeIsPaidFirstPerLeg() public {
        _lock(address(stock), 2 * S);
        _lock(address(eth), 1e18);
        _lock(address(spy), 2e18);
        _borrow(address(stock), 200 * U);
        _borrow(address(eth), 1000 * U);
        _borrow(address(spy), 300 * U);
        vm.warp(block.timestamp + 200 days);
        uint256 fS = vault.borrowFeeOf(address(stock));
        uint256 fE = vault.borrowFeeOf(address(eth));
        uint256 fP = vault.borrowFeeOf(address(spy));
        uint256 dS = vault.debtOf(address(stock));
        uint256 dE = vault.debtOf(address(eth));
        uint256 dP = vault.debtOf(address(spy));
        assertGt(fP, 1000, "spy fee owed");

        // Riskiest first: stock (91% of its cap) gets the most, eth some, spy only half its fee.
        uint256 pS = 60 * U;
        uint256 pE = 20 * U;
        uint256 pP = fP / 2;
        usdc.mint(alice, pS + pE + pP);
        _batch(_three(_repayCall(address(stock), pS), _repayCall(address(eth), pE), _repayCall(address(spy), pP)));
        assertApproxEqAbs(dS - vault.debtOf(address(stock)), pS - fS, 2);
        assertApproxEqAbs(dE - vault.debtOf(address(eth)), pE - fE, 2);
        assertEq(vault.debtOf(address(spy)), dP, "a part below the fee leaves the loan as it was");
        assertEq(vault.borrowFeeOwed(address(spy)), fP - pP);
        assertEq(usdc.balanceOf(treasury), fS + fE + pP);
        assertEq(usdc.balanceOf(alice), 0, "the vault pulled exactly the parts");
    }

    // ------------------------------------------------- 7. the vault cap vs web/lib/withdraw-limit.ts

    /// The exact vectors of web/lib/withdraw-limit.test.ts, through the Solidity port.
    function test_withdrawLimitPort_matchesTheTypeScriptVectors() public pure {
        uint256 one = 1e18;
        (uint256 unl, uint256 stays, bool unknown) = _withdrawLimit(2 * one, 0, 0, 100e6, 5000);
        assertEq(unl, 2 * one);
        (unl, stays, unknown) = _withdrawLimit(one, 5e6, 0, 20e6, 5000);
        assertEq(stays, (one * 101 + 199) / 200, "ceil(1e18 * 5 * 10100 / (20 * 5000))");
        assertEq(unl, one - stays);
        (unl, stays,) = _withdrawLimit(one, 10e6, 0, 20e6, 5000);
        assertEq(unl, 0, "at the cap nothing locked comes out");
        assertEq(stays, one);
        (unl,, unknown) = _withdrawLimit(one, 1e6, 0, 0, 5000);
        assertEq(unl, 0);
        assertTrue(unknown);
        (uint256 noFee,,) = _withdrawLimit(one, 5e6, 0, 20e6, 5000);
        (uint256 withFee,,) = _withdrawLimit(one, 5e6, 1e6, 20e6, 5000);
        assertLt(withFee, noFee, "the fee counts as loan");
    }

    /// Live numbers into the port, then the vault: the formula's amount passes _checkCap with about 1% to spare,
    /// its no-margin boundary is the contract's own boundary, and clearly more reverts BorrowCapExceeded.
    struct Limits {
        uint256 unlockable;
        uint256 stays;
        uint256 boundary;
        uint256 fee;
        uint256 delta;
    }

    /// Live vault numbers into the withdraw-limit port, and the contract's own no-margin boundary.
    function _limits(address token) internal view returns (Limits memory l) {
        uint256 col = vault.collateralOf(token);
        uint256 debt = vault.debtOf(token);
        uint256 maxDebt = MorphoLendingAdapter(bf.lendingAdapterOf(token)).maxDebt(address(vault));
        uint256 cap = vault.borrowCapBps();
        l.fee = vault.borrowFeeOf(token);
        (l.unlockable, l.stays,) = _withdrawLimit(col, debt, l.fee, maxDebt, cap);
        l.boundary = col - _minLockedNoMargin(col, debt, maxDebt, cap);
        l.delta = col / 100_000; // 0.001%: far above integer rounding, far below the 1% margin
    }

    function _checkWithdrawFormula(address token, uint256 idleExtra, bool warpFirst) internal {
        Limits memory l = _limits(token);
        assertGt(l.unlockable, 0, "case has something to unlock");
        assertLe(l.unlockable, l.boundary, "the formula is never looser than the contract");

        uint256 snap = vm.snapshotState();
        // Clearly past the contract's boundary: refused, through withdraw (idle first, then the collateral).
        vm.prank(alice);
        vm.expectPartialRevert(EmployeeVault.BorrowCapExceeded.selector);
        vault.withdraw(token, idleExtra + l.boundary + l.delta, alice);
        // Just inside the contract's boundary: accepted.
        vm.prank(alice);
        vault.removeCollateral(token, l.boundary - l.delta);
        vm.revertToState(snap);

        if (warpFirst) vm.warp(block.timestamp + 1 days); // interest builds while the person signs
        uint256 before = IERC20(token).balanceOf(alice);
        vm.prank(alice);
        vault.withdraw(token, idleExtra + l.unlockable, alice);
        assertEq(IERC20(token).balanceOf(alice) - before, idleExtra + l.unlockable);
        assertEq(vault.collateralOf(token), l.stays);
        assertEq(vault.idleOf(token), 0, "idle went first");
        // About 1% left over the loan plus the fee (3 units of rounding); after a day of interest still 0.9%.
        uint256 owed = vault.debtOf(token) + (warpFirst ? 0 : l.fee);
        uint256 margin = warpFirst ? MARGIN_BPS - 10 : MARGIN_BPS;
        assertLe(owed * (10_000 + margin), vault.borrowLimit(token) * 10_000 + 3 * 10_000);
    }

    function test_checkCap_matchesWithdrawLimit_stockDefaultCap() public {
        _lock(address(stock), 2 * S);
        _borrow(address(stock), 100 * U);
        _checkWithdrawFormula(address(stock), 0, false);
    }

    function test_checkCap_matchesWithdrawLimit_ethHighCap_withIdle() public {
        _lock(address(eth), 1e18);
        vm.startPrank(alice);
        vault.depositStock(address(eth), 0.3e18);
        vault.setBorrowCapBps(6500);
        vm.stopPrank();
        _borrow(address(eth), 1000 * U);
        _checkWithdrawFormula(address(eth), 0.3e18, false);
    }

    function test_checkCap_matchesWithdrawLimit_spyWithFeeAndInterest() public {
        _lock(address(spy), 2e18);
        _borrow(address(spy), 400 * U);
        vm.warp(block.timestamp + 180 days);
        assertGt(vault.borrowFeeOf(address(spy)), 0);
        _checkWithdrawFormula(address(spy), 0, false);
    }

    function test_checkCap_withdrawLimit_survivesADayOfInterest() public {
        _lock(address(stock), 2 * S);
        _borrow(address(stock), 150 * U);
        _checkWithdrawFormula(address(stock), 0, true);
    }

    function test_checkCap_withdrawLimit_edges_noLoan_atCap_priceRefused() public {
        // No loan: everything comes out.
        _lock(address(eth), 1e18);
        (uint256 unl,,) = _withdrawLimit(1e18, 0, 0, ethAdapter.maxDebt(address(vault)), vault.borrowCapBps());
        assertEq(unl, 1e18);
        uint256 snap = vm.snapshotState();
        vm.prank(alice);
        vault.withdraw(address(eth), unl, alice);
        vm.revertToState(snap);

        // At the cap: the formula unlocks nothing and the vault refuses even a sliver.
        _lock(address(stock), 2 * S);
        _borrow(address(stock), vault.borrowLimit(address(stock)) - 1);
        (unl,,) = _withdrawLimit(
            vault.collateralOf(address(stock)), vault.debtOf(address(stock)), 0, adapter.maxDebt(address(vault)), vault.borrowCapBps()
        );
        assertEq(unl, 0);
        vm.prank(alice);
        vm.expectPartialRevert(EmployeeVault.BorrowCapExceeded.selector);
        vault.removeCollateral(address(stock), S / 100_000);

        // Price refused with a loan open: the app cannot read maxDebt (limitUnknown, nothing out), and the vault
        // refuses too.
        _refusePrice(address(oracle));
        vm.expectRevert(bytes("price refused"));
        adapter.maxDebt(address(vault));
        bool unknown;
        (unl,, unknown) = _withdrawLimit(2 * S, vault.debtOf(address(stock)), 0, 0, vault.borrowCapBps());
        assertTrue(unknown);
        assertEq(unl, 0);
        vm.prank(alice);
        vm.expectRevert(bytes("price refused"));
        vault.removeCollateral(address(stock), 1);
    }

    // ------------------------------------------------- 8. rebalance in one batch

    /// Weak stock leg, strong eth and spy legs, the owner's wallet empty. Borrow on the strong legs to the wallet,
    /// then repay the weak leg from it, in one batch. The wallet ends exactly where it started.
    function test_rebalance_borrowStrongRepayWeak_oneBatch() public {
        _lock(address(stock), 2 * S);
        _lock(address(eth), 1e18);
        _lock(address(spy), 2e18);
        _borrow(address(stock), 210 * U);
        _borrow(address(eth), 500 * U);
        _borrow(address(spy), 100 * U);
        _setPrice(300e8); // stock leg: limit $375, health 1.79, over its 50% cap
        vm.warp(block.timestamp + 30 days);
        assertEq(usdc.balanceOf(alice), 0, "wallet starts at zero");

        uint256 dS = vault.debtOf(address(stock));
        uint256 dE = vault.debtOf(address(eth));
        uint256 dP = vault.debtOf(address(spy));
        uint256 fS = vault.borrowFeeOf(address(stock));
        uint256 hS = vault.healthFactor(address(stock));
        assertGt(fS, 0);
        uint256 toEth = 40 * U;
        uint256 toSpy = 20 * U;
        uint256 x = toEth + toSpy;
        assertLt(x, dS + fS, "x stays under the weak leg's debt plus fee");

        _batch(_three(_borrowCall(address(eth), toEth, alice), _borrowCall(address(spy), toSpy, alice), _repayCall(address(stock), x)));

        assertEq(usdc.balanceOf(alice), 0, "wallet back to exactly zero");
        assertApproxEqAbs(vault.debtOf(address(eth)) - dE, toEth, 1, "strong legs up by their parts");
        assertApproxEqAbs(vault.debtOf(address(spy)) - dP, toSpy, 1);
        assertApproxEqAbs(dS - vault.debtOf(address(stock)), x - fS, 2, "weak leg down by x minus its fee");
        assertGt(vault.healthFactor(address(stock)), hS, "weakest health up");
        assertEq(usdc.balanceOf(treasury), fS, "only the weak leg's built-up fee is paid");
        assertLe(vault.debtOf(address(eth)), vault.borrowLimit(address(eth)));
        assertLe(vault.debtOf(address(spy)), vault.borrowLimit(address(spy)));
    }

    function test_rebalance_strongLegOverItsCap_undoesTheWholeBatch() public {
        _lock(address(stock), 2 * S);
        _lock(address(spy), 2e18);
        _borrow(address(stock), 210 * U);
        _borrow(address(spy), 100 * U);
        _setPrice(300e8);
        uint256 dS = vault.debtOf(address(stock));
        uint256 dP = vault.debtOf(address(spy));
        // spy cap: 2 x $600 x 86% x 50% = $516; 100 + 450 is over it.
        vm.prank(alice);
        vm.expectPartialRevert(EmployeeVault.BorrowCapExceeded.selector);
        vault.multicall(_two(_borrowCall(address(spy), 450 * U, alice), _repayCall(address(stock), 450 * U)));
        assertEq(vault.debtOf(address(stock)), dS);
        assertEq(vault.debtOf(address(spy)), dP);
        assertEq(usdc.balanceOf(alice), 0);
    }

    /// Repay a leg in full and unlock it in one batch while the other legs stay open ("repay and unlock").
    function test_repayAndUnlock_oneLeg_othersStayOpen() public {
        _lock(address(stock), 2 * S);
        _lock(address(eth), 1e18);
        _borrow(address(stock), 100 * U);
        _borrow(address(eth), 500 * U);
        vm.warp(block.timestamp + 10 days);
        usdc.mint(alice, 101 * U);
        _batch(
            _two(_repayCall(address(stock), type(uint256).max), abi.encodeCall(EmployeeVault.removeCollateral, (address(stock), 2 * S)))
        );
        assertEq(vault.debtOf(address(stock)), 0);
        assertEq(vault.idleOf(address(stock)), 2 * S);
        assertGt(vault.debtOf(address(eth)), 500 * U);
        assertEq(vault.collateralOf(address(eth)), 1e18);
    }
}
