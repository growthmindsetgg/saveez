// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {BaseTest} from "./Base.t.sol";
import {EmployeeVault} from "../src/EmployeeVault.sol";
import {SellRouter} from "../src/SellRouter.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {ISellAdapter, IPriceAdapter} from "../src/interfaces/IAdapters.sol";
import {OracleSellAdapter, LyingSellAdapter, ShortPullSellAdapter} from "./mocks/SellMocks.sol";

/// @dev SellRouter: market sells and limit sell orders, from the vault or the wallet, on the shared fixtures (real
/// Morpho Blue for collateral). The exchange is OracleSellAdapter: it pays the oracle value minus/plus an edge.
contract SellRouterTest is BaseTest {
    uint16 internal constant KEEPER_CAP = 100; // 1%
    bytes4 internal constant ORACLE_PAUSED = 0x7706ba52;

    SellRouter internal router;
    OracleSellAdapter internal desk;
    address internal keeper = makeAddr("keeper");
    address internal executor = makeAddr("executor");
    EmployeeVault internal vault;

    // 1 stock token (8 decimals) is worth 350 USDC at the oracle.
    uint256 internal constant ONE = 1e8;
    uint256 internal constant ONE_VALUE = 350 * 1e6;

    function setUp() public override {
        super.setUp();
        desk = new OracleSellAdapter(IERC20(address(usdc)), IPriceAdapter(address(priceAdapter)));
        router = _router(guard, desk);
        vault = _vaultWith(alice, 10 * ONE);
        vm.prank(alice);
        vault.setSellRouter(address(router), true);
    }

    // ------------------------------------------------------------------ helpers

    function _router(PriceGuard g, ISellAdapter a) internal returns (SellRouter) {
        return new SellRouter(IERC20(address(usdc)), factory, a, g, keeper, KEEPER_CAP);
    }

    function _vaultWith(address who, uint256 amount) internal returns (EmployeeVault v) {
        v = EmployeeVault(factory.createVault(who));
        vm.prank(demoAdmin);
        stock.mint(who, amount);
        vm.startPrank(who);
        stock.approve(address(v), amount);
        v.depositStock(address(stock), amount);
        vm.stopPrank();
    }

    function _place(uint256 amount, uint256 limitPrice, uint16 slip, uint40 expiresAt, SellRouter.Account src, SellRouter.Account dst)
        internal
        returns (uint256 id)
    {
        vm.prank(alice);
        id = router.placeOrder(address(stock), uint128(amount), uint128(limitPrice), slip, expiresAt, src, dst);
    }

    /// Vault order, proceeds to the vault, limit `limitPrice` USDC per whole token.
    function _placeVault(uint256 amount, uint256 limitPrice, uint16 slip) internal returns (uint256) {
        return _place(amount, limitPrice, slip, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
    }

    function _status(uint256 id) internal view returns (SellRouter.Status) {
        return router.getOrder(id).status;
    }

    function _guardAged(uint32 age, uint24 fee) internal returns (PriceGuard) {
        address[] memory tokens = new address[](2);
        uint32[] memory ages = new uint32[](2);
        uint24[] memory fees = new uint24[](2);
        tokens[0] = address(stock);
        tokens[1] = address(eth);
        ages[0] = age;
        ages[1] = age;
        fees[0] = fee;
        fees[1] = fee;
        return new PriceGuard(IPriceAdapter(address(priceAdapter)), IERC20Metadata(address(usdc)), tokens, ages, fees, address(0));
    }

    function _assertRouterEmpty(SellRouter r) internal view {
        assertEq(stock.balanceOf(address(r)), 0, "router holds no stock");
        assertEq(usdc.balanceOf(address(r)), 0, "router holds no cash");
        assertEq(stock.allowance(address(r), address(desk)), 0, "approval reset");
    }

    // ------------------------------------------------------------------ constructor

    function test_constructor_checks() public {
        vm.expectRevert(SellRouter.BadSlippage.selector);
        new SellRouter(IERC20(address(usdc)), factory, desk, guard, keeper, 0);
        vm.expectRevert(SellRouter.BadSlippage.selector);
        new SellRouter(IERC20(address(usdc)), factory, desk, guard, keeper, 1001);
        vm.expectRevert(SellRouter.ZeroAddress.selector);
        new SellRouter(IERC20(address(usdc)), factory, ISellAdapter(address(0)), guard, keeper, 100);
        vm.expectRevert(SellRouter.ZeroAddress.selector);
        new SellRouter(IERC20(address(usdc)), factory, desk, PriceGuard(address(0)), keeper, 100);
        assertEq(router.keeper(), keeper);
        assertEq(router.keeperMaxSlippageBps(), KEEPER_CAP);
        assertEq(address(router.sellAdapter()), address(desk));
    }

    // ------------------------------------------------------------------ market sell

    function test_sell_vaultToVault_freeAndExact() public {
        vm.prank(alice);
        uint256 out = router.sell(address(stock), 2 * ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        assertEq(out, 2 * ONE_VALUE, "full oracle value, no fee");
        assertEq(usdc.balanceOf(address(vault)), 2 * ONE_VALUE);
        assertEq(vault.idleOf(address(stock)), 8 * ONE);
        assertEq(usdc.balanceOf(alice), 0);
        _assertRouterEmpty(router);
    }

    function test_sell_vaultToWallet() public {
        vm.expectEmit(address(router));
        emit SellRouter.Sold(alice, address(stock), ONE, ONE_VALUE, (ONE_VALUE * 99) / 100, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        vm.prank(alice);
        router.sell(address(stock), ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        assertEq(usdc.balanceOf(alice), ONE_VALUE);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_sell_fromWallet_pullsExactlyTheApprovedAmount() public {
        vm.prank(demoAdmin);
        stock.mint(bob, 3 * ONE);
        vm.startPrank(bob);
        stock.approve(address(router), ONE);
        router.sell(address(stock), ONE, 0, 0, SellRouter.Account.Wallet, SellRouter.Account.Vault);
        vm.stopPrank();
        assertEq(stock.balanceOf(bob), 2 * ONE);
        assertEq(stock.allowance(bob, address(router)), 0);
        assertEq(usdc.balanceOf(factory.vaultOf(bob)), ONE_VALUE, "vault created for the seller, proceeds there");
        _assertRouterEmpty(router);
        // Without allowance nothing more can be pulled.
        vm.prank(bob);
        vm.expectRevert();
        router.sell(address(stock), ONE, 0, 0, SellRouter.Account.Wallet, SellRouter.Account.Wallet);
    }

    function test_sell_minimumFromOracleAndSlippage() public {
        desk.setEdge(200, 0); // pool pays 2% under the oracle
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OracleSellAdapter.SlippageExceeded.selector, (ONE_VALUE * 98) / 100, (ONE_VALUE * 99) / 100));
        router.sell(address(stock), ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.prank(alice);
        uint256 out = router.sell(address(stock), ONE, 300, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        assertEq(out, (ONE_VALUE * 98) / 100);
    }

    function test_sell_ownMinimumAboveOracleFloorBinds() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(OracleSellAdapter.SlippageExceeded.selector, ONE_VALUE, ONE_VALUE + 1));
        router.sell(address(stock), ONE, 1000, ONE_VALUE + 1, SellRouter.Account.Vault, SellRouter.Account.Vault);
    }

    function test_sell_slippageAbove10Percent_refused() public {
        vm.prank(alice);
        vm.expectRevert(SellRouter.BadSlippage.selector);
        router.sell(address(stock), ONE, 1001, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
    }

    function test_sell_poolFeeAware() public {
        SellRouter r = _router(_guardAged(type(uint32).max, 3000), desk); // 0.3% pool
        vm.prank(alice);
        vault.setSellRouter(address(r), true);
        desk.setEdge(30, 0); // exactly the pool fee under the oracle
        vm.prank(alice);
        uint256 out = r.sell(address(stock), ONE, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        assertEq(out, (ONE_VALUE * 997) / 1000, "0 slippage still fills after the pool fee");
        desk.setEdge(31, 0);
        vm.prank(alice);
        vm.expectRevert();
        r.sell(address(stock), ONE, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
    }

    function test_sell_unsupportedOrZero_refused() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.UnsupportedStock.selector, address(usdc)));
        router.sell(address(usdc), ONE, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.expectRevert(SellRouter.ZeroAmount.selector);
        router.sell(address(stock), 0, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        // So small the floor rounds to zero: refused rather than sold for nothing.
        vm.expectRevert(SellRouter.ZeroAmount.selector);
        router.sell(address(eth), 1, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Vault); // 1 wei of an 18-decimal token
        vm.stopPrank();
    }

    function test_sell_needsTheOwnersRouterApproval() public {
        vm.prank(alice);
        vault.setSellRouter(address(router), false);
        vm.prank(alice);
        vm.expectRevert(EmployeeVault.NotSellRouter.selector);
        router.sell(address(stock), ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
    }

    /// Nobody but the owner can switch a router on, and nothing but an approved router can take stock.
    function test_vault_releaseForSale_onlyApprovedRouter_onlyFreeStock() public {
        vm.prank(attacker);
        vm.expectRevert(EmployeeVault.NotOwner.selector);
        vault.setSellRouter(attacker, true);
        vm.prank(attacker);
        vm.expectRevert(EmployeeVault.NotSellRouter.selector);
        vault.releaseForSale(address(stock), ONE);
        // Even the approved router may take only listed assets: never USDC or the earning position.
        usdc.mint(address(vault), 100 * U);
        vm.prank(address(router));
        vm.expectRevert(abi.encodeWithSelector(EmployeeVault.UnsupportedStock.selector, address(usdc)));
        vault.releaseForSale(address(usdc), 1);
        vm.prank(address(router));
        vm.expectRevert(abi.encodeWithSelector(EmployeeVault.UnsupportedStock.selector, address(yieldVault)));
        vault.releaseForSale(address(yieldVault), 1);
        vm.prank(address(router));
        vm.expectRevert(abi.encodeWithSelector(EmployeeVault.ExceedsFreeBalance.selector, 10 * ONE));
        vault.releaseForSale(address(stock), 10 * ONE + 1);
        vm.prank(alice);
        vm.expectRevert(EmployeeVault.ZeroAddress.selector);
        vault.setSellRouter(address(0), true);
    }

    /// A stranger's market sell can only ever touch the stranger's own vault.
    function test_sell_strangerCannotTouchSomeoneElsesVault() public {
        vm.prank(attacker);
        vm.expectRevert(SellRouter.NoVault.selector);
        router.sell(address(stock), ONE, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        _vaultWith(attacker, ONE);
        vm.prank(attacker);
        vm.expectRevert(EmployeeVault.NotSellRouter.selector); // attacker never approved it in their own vault
        router.sell(address(stock), ONE, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        assertEq(vault.idleOf(address(stock)), 10 * ONE, "alice untouched");
    }

    function test_sell_collateralCannotBeSold() public {
        vm.prank(alice);
        vault.addCollateral(address(stock), 8 * ONE);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(EmployeeVault.ExceedsFreeBalance.selector, 2 * ONE));
        router.sell(address(stock), 3 * ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        // The free part sells; the collateral stays locked.
        vm.prank(alice);
        router.sell(address(stock), 2 * ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        assertEq(vault.collateralOf(address(stock)), 8 * ONE);
        assertEq(vault.idleOf(address(stock)), 0);
    }

    /// With a loan open, a sale never touches collateral and the loan and repay rules are unchanged.
    function test_sell_withLoan_repayUnchanged() public {
        vm.prank(alice);
        vault.borrow(address(stock), 8 * ONE, 500 * U, alice);
        uint256 debt = vault.debtOf(address(stock));
        vm.prank(alice);
        router.sell(address(stock), 2 * ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        assertEq(vault.debtOf(address(stock)), debt);
        assertEq(vault.collateralOf(address(stock)), 8 * ONE);
        // Repay still pulls from the payer (not from the sale proceeds sitting in the vault).
        usdc.mint(bob, 1000 * U);
        vm.startPrank(bob);
        usdc.approve(address(vault), type(uint256).max);
        vault.repay(address(stock), type(uint256).max);
        vm.stopPrank();
        assertEq(vault.debtOf(address(stock)), 0);
        assertEq(usdc.balanceOf(address(vault)), 2 * ONE_VALUE, "proceeds untouched by repay");
    }

    function test_sell_stalePriceRefused() public {
        SellRouter r = _router(_guardAged(1 hours, 0), desk);
        vm.prank(alice);
        vault.setSellRouter(address(r), true);
        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(alice);
        vm.expectRevert();
        r.sell(address(stock), ONE, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        _setPrice(PRICE); // fresh again
        vm.prank(alice);
        r.sell(address(stock), ONE, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
    }

    function test_sell_oraclePausedRefused() public {
        vm.mockCall(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), abi.encode(false));
        SellRouter r = _router(_guardAged(type(uint32).max, 0), desk);
        vm.prank(alice);
        vault.setSellRouter(address(r), true);
        vm.mockCall(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), abi.encode(true));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(stock)));
        r.sell(address(stock), ONE, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
    }

    /// A broken exchange that pays less than the minimum, or pulls less than it was given, is caught by the router.
    function test_sell_brokenExchangeCaught() public {
        LyingSellAdapter liar = new LyingSellAdapter(IERC20(address(usdc)), IPriceAdapter(address(priceAdapter)));
        SellRouter r = _router(guard, liar);
        vm.prank(alice);
        vault.setSellRouter(address(r), true);
        uint256 floor = (ONE_VALUE * 99) / 100;
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.BelowMinimum.selector, floor - 1, floor));
        r.sell(address(stock), ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);

        ShortPullSellAdapter shorty = new ShortPullSellAdapter(IERC20(address(usdc)), IPriceAdapter(address(priceAdapter)));
        r = _router(guard, shorty);
        vm.prank(alice);
        vault.setSellRouter(address(r), true);
        vm.prank(alice);
        vm.expectRevert(SellRouter.BadTransfer.selector);
        r.sell(address(stock), ONE, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
    }

    // ------------------------------------------------------------------ placing orders

    function test_place_recordsAndLists() public {
        vm.expectEmit(address(router));
        emit SellRouter.OrderPlaced(1, alice, address(stock), 2 * ONE, 360e6, 50, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        uint256 id = _place(2 * ONE, 360e6, 50, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        assertEq(id, 1);
        SellRouter.Order memory o = router.getOrder(id);
        assertEq(o.owner, alice);
        assertEq(o.stock, address(stock));
        assertEq(o.amount, 2 * ONE);
        assertEq(o.limitPrice, 360e6);
        assertEq(o.maxSlippageBps, 50);
        assertEq(uint8(o.status), uint8(SellRouter.Status.Open));
        assertEq(uint8(o.proceedsTo), uint8(SellRouter.Account.Wallet));
        assertEq(o.createdAt, block.timestamp);
        assertEq(router.limitUsdcOut(id), 720e6);
        assertEq(router.openOrderCount(alice), 1);
        assertEq(router.openOrderCountAll(), 1);
        assertEq(router.orderCount(), 1);
        // An order reserves nothing: the tokens stay free in the vault.
        assertEq(vault.idleOf(address(stock)), 10 * ONE);
    }

    function test_place_validation() public {
        vm.startPrank(alice);
        vm.expectRevert(SellRouter.ZeroAmount.selector);
        router.placeOrder(address(stock), 0, 1, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.expectRevert(SellRouter.ZeroAmount.selector);
        router.placeOrder(address(stock), 1, 0, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.expectRevert(SellRouter.BadSlippage.selector);
        router.placeOrder(address(stock), 1, 1, 1001, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.expectRevert(SellRouter.BadExpiry.selector);
        router.placeOrder(address(stock), 1, 1, 0, uint40(block.timestamp), SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.expectRevert(SellRouter.BadExpiry.selector);
        router.placeOrder(address(stock), 1, 1, 0, uint40(block.timestamp + 366 days), SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.UnsupportedStock.selector, address(usdc)));
        router.placeOrder(address(usdc), 1, 1, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vault.setSellRouter(address(router), false);
        vm.expectRevert(SellRouter.RouterNotApproved.selector);
        router.placeOrder(address(stock), 1, 1, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.stopPrank();
        vm.prank(bob); // no vault
        vm.expectRevert(SellRouter.NoVault.selector);
        router.placeOrder(address(stock), 1, 1, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        // A wallet order needs no vault (the vault is created at fill if the proceeds go there).
        vm.prank(bob);
        router.placeOrder(address(stock), 1, 1, 0, uint40(block.timestamp + 365 days), SellRouter.Account.Wallet, SellRouter.Account.Vault);
    }

    function test_place_capOnOpenOrders() public {
        for (uint256 i; i < router.MAX_OPEN_ORDERS(); ++i) {
            _placeVault(ONE, 1e6, 0);
        }
        vm.prank(alice);
        vm.expectRevert(SellRouter.TooManyOpenOrders.selector);
        router.placeOrder(address(stock), 1, 1, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.prank(alice);
        router.cancelOrder(7);
        _placeVault(ONE, 1e6, 0); // room again
    }

    // ------------------------------------------------------------------ filling

    function test_fill_byKeeper_atOrAboveLimit_proceedsToOwner() public {
        uint256 id = _place(2 * ONE, 349e6, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        (bool ok, SellRouter.FillCheck why, uint256 minOut) = router.canFill(id);
        assertTrue(ok);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.Ok));
        assertEq(minOut, 2 * ONE_VALUE, "oracle floor (0 slippage) above the limit");
        assertEq(router.minUsdcOutFor(id, keeper), minOut);

        vm.expectEmit(address(router));
        emit SellRouter.OrderFilled(id, alice, keeper, address(stock), 2 * ONE, 2 * ONE_VALUE, 2 * ONE_VALUE);
        vm.prank(keeper);
        uint256 out = router.fillOrder(id);
        assertEq(out, 2 * ONE_VALUE);
        assertEq(usdc.balanceOf(alice), out, "proceeds to the owner's wallet");
        assertEq(usdc.balanceOf(keeper), 0, "never to the filler");
        assertEq(uint8(_status(id)), uint8(SellRouter.Status.Filled));
        assertEq(router.openOrderCount(alice), 0);
        assertEq(router.openOrderCountAll(), 0);
        _assertRouterEmpty(router);
        // Filled once only.
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.NotOpen.selector, SellRouter.Status.Filled));
        router.fillOrder(id);
    }

    function test_fill_belowLimit_reverts_orderStaysOpen() public {
        uint256 id = _placeVault(ONE, 351e6, 1000); // limit above the oracle (350)
        (bool ok, SellRouter.FillCheck why, uint256 minOut) = router.canFill(id);
        assertFalse(ok);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.LimitNotReached));
        assertEq(minOut, 351e6);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(OracleSellAdapter.SlippageExceeded.selector, ONE_VALUE, 351e6));
        router.fillOrder(id);
        assertEq(uint8(_status(id)), uint8(SellRouter.Status.Open));
        // The price rises: now it fills, at or above the limit.
        _setPrice(352e8);
        vm.prank(keeper);
        uint256 out = router.fillOrder(id);
        assertGe(out, 351e6);
        assertEq(usdc.balanceOf(address(vault)), out);
    }

    /// The pool may pay more than the oracle: the limit is what counts, so the order fills (canFill only hints).
    function test_fill_poolAboveOracle_meetsLimit() public {
        uint256 id = _placeVault(ONE, 355e6, 0);
        desk.setEdge(0, 200); // pool 2% above the oracle
        vm.prank(keeper);
        uint256 out = router.fillOrder(id);
        assertEq(out, (ONE_VALUE * 102) / 100);
    }

    function test_fill_strangerRefused() public {
        uint256 id = _placeVault(ONE, 1e6, 1000);
        (bool ok, SellRouter.FillCheck why,) = router.canFillBy(id, attacker);
        assertFalse(ok);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.NotAllowed));
        vm.prank(attacker);
        vm.expectRevert(SellRouter.NotExecutor.selector);
        router.fillOrder(id);
    }

    function test_fill_executorApprovedThenRemoved() public {
        uint256 id1 = _placeVault(ONE, 1e6, 0);
        uint256 id2 = _placeVault(ONE, 1e6, 0);
        vm.prank(alice);
        router.setExecutor(executor, true);
        assertTrue(router.canExecute(alice, executor));
        vm.prank(executor);
        router.fillOrder(id1);
        vm.prank(alice);
        router.setExecutor(executor, false);
        vm.prank(executor);
        vm.expectRevert(SellRouter.NotExecutor.selector);
        router.fillOrder(id2);
        vm.prank(alice);
        vm.expectRevert(SellRouter.ZeroAddress.selector);
        router.setExecutor(address(0), true);
    }

    function test_fill_keeperSwitchedOff() public {
        uint256 id = _placeVault(ONE, 1e6, 0);
        vm.prank(alice);
        router.setKeeperAllowed(false);
        assertFalse(router.keeperAllowed(alice));
        vm.prank(keeper);
        vm.expectRevert(SellRouter.NotExecutor.selector);
        router.fillOrder(id);
        vm.prank(alice);
        router.setKeeperAllowed(true);
        vm.prank(keeper);
        router.fillOrder(id);
    }

    function test_fill_ownerFillsOwnOrder() public {
        uint256 id = _placeVault(ONE, 1e6, 0);
        vm.prank(alice);
        router.fillOrder(id);
        assertEq(uint8(_status(id)), uint8(SellRouter.Status.Filled));
    }

    /// A leaked keeper key cannot fill below the oracle minus its 1% cap, even when the limit is near zero and the
    /// order allows 10%. The owner and their executor keep the order's own 10%.
    function test_fill_keeperBoundedByCap_evenWithTinyLimit() public {
        uint256 id = _placeVault(ONE, 1, 1000); // limit: 1 base unit per token
        desk.setEdge(500, 0); // the pool pays 5% under the oracle (a pushed pool)
        assertEq(router.slippageFor(id, keeper), KEEPER_CAP);
        assertEq(router.slippageFor(id, alice), 1000);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(OracleSellAdapter.SlippageExceeded.selector, (ONE_VALUE * 95) / 100, (ONE_VALUE * 99) / 100));
        router.fillOrder(id);
        vm.prank(alice);
        router.setExecutor(executor, true);
        vm.prank(executor);
        uint256 out = router.fillOrder(id);
        assertEq(out, (ONE_VALUE * 95) / 100);
    }

    function test_fill_keeperUsesOrderSlippageWhenTighter() public {
        uint256 id = _placeVault(ONE, 1, 20); // 0.2%
        assertEq(router.slippageFor(id, keeper), 20);
        desk.setEdge(30, 0);
        vm.prank(keeper);
        vm.expectRevert();
        router.fillOrder(id);
    }

    function test_fill_stalePrice_refused_andReported() public {
        SellRouter r = _router(_guardAged(1 hours, 0), desk);
        vm.prank(alice);
        vault.setSellRouter(address(r), true);
        vm.prank(alice);
        uint256 id = r.placeOrder(address(stock), uint128(ONE), 1e6, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.warp(block.timestamp + 2 hours);
        (bool ok, SellRouter.FillCheck why,) = r.canFill(id);
        assertFalse(ok);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.PriceUnavailable));
        vm.prank(keeper);
        vm.expectRevert();
        r.fillOrder(id);
        vm.prank(alice); // the owner too: every sale needs a good price
        vm.expectRevert();
        r.fillOrder(id);
    }

    function test_fill_oraclePaused_refused_andReported() public {
        vm.mockCall(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), abi.encode(false));
        SellRouter r = _router(_guardAged(type(uint32).max, 0), desk);
        vm.prank(alice);
        vault.setSellRouter(address(r), true);
        vm.prank(alice);
        uint256 id = r.placeOrder(address(stock), uint128(ONE), 1e6, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.mockCall(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), abi.encode(true));
        (, SellRouter.FillCheck why,) = r.canFill(id);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.PriceUnavailable));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(stock)));
        r.fillOrder(id);
        vm.mockCall(address(stock), abi.encodeWithSelector(ORACLE_PAUSED), abi.encode(false));
        vm.prank(keeper);
        r.fillOrder(id);
    }

    // ------------------------------------------------------------------ expiry

    function test_expiry_fillUntilThenExpire() public {
        uint40 until = uint40(block.timestamp + 1 days);
        uint256 a = _place(ONE, 1e6, 0, until, SellRouter.Account.Vault, SellRouter.Account.Vault);
        uint256 b = _place(ONE, 1e6, 0, until, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.expectRevert(SellRouter.NotExpired.selector);
        router.expireOrder(a);
        vm.warp(until); // the last fillable moment
        vm.prank(keeper);
        router.fillOrder(a);
        vm.warp(until + 1);
        (, SellRouter.FillCheck why,) = router.canFill(b);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.Expired));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.OrderHasExpired.selector, until));
        router.fillOrder(b);
        vm.expectEmit(address(router));
        emit SellRouter.OrderExpired(b, alice);
        vm.prank(attacker); // anyone may close it: nothing moves
        router.expireOrder(b);
        assertEq(uint8(_status(b)), uint8(SellRouter.Status.Expired));
        assertEq(router.openOrderCount(alice), 0);
        assertEq(vault.idleOf(address(stock)), 9 * ONE, "the expired order's tokens never left");
        vm.expectRevert(abi.encodeWithSelector(SellRouter.NotOpen.selector, SellRouter.Status.Expired));
        router.expireOrder(b);
    }

    function test_expireOrders_skipsTheRest() public {
        uint40 until = uint40(block.timestamp + 1 days);
        uint256 a = _place(ONE, 1e6, 0, until, SellRouter.Account.Vault, SellRouter.Account.Vault);
        uint256 b = _placeVault(ONE, 1e6, 0); // no expiry
        uint256 c = _place(ONE, 1e6, 0, until, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.prank(alice);
        router.cancelOrder(c);
        vm.warp(until + 1);
        uint256[] memory ids = new uint256[](4);
        (ids[0], ids[1], ids[2], ids[3]) = (a, b, c, 999);
        assertEq(router.expireOrders(ids), 1);
        assertEq(uint8(_status(a)), uint8(SellRouter.Status.Expired));
        assertEq(uint8(_status(b)), uint8(SellRouter.Status.Open));
        assertEq(uint8(_status(c)), uint8(SellRouter.Status.Cancelled));
    }

    // ------------------------------------------------------------------ cancel and races

    function test_cancel_onlyOwner_andRaces() public {
        uint256 id = _placeVault(ONE, 1e6, 0);
        vm.prank(keeper);
        vm.expectRevert(SellRouter.NotOrderOwner.selector);
        router.cancelOrder(id);
        vm.prank(attacker);
        vm.expectRevert(SellRouter.NotOrderOwner.selector);
        router.cancelOrder(id);

        // Cancel lands first: the keeper's fill in the same block is refused.
        vm.expectEmit(address(router));
        emit SellRouter.OrderCancelled(id, alice);
        vm.prank(alice);
        router.cancelOrder(id);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.NotOpen.selector, SellRouter.Status.Cancelled));
        router.fillOrder(id);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.NotOpen.selector, SellRouter.Status.Cancelled));
        router.cancelOrder(id);

        // Fill lands first: the cancel is refused and nothing more is sold.
        uint256 id2 = _placeVault(ONE, 1e6, 0);
        vm.prank(keeper);
        router.fillOrder(id2);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.NotOpen.selector, SellRouter.Status.Filled));
        router.cancelOrder(id2);
        assertEq(vault.idleOf(address(stock)), 9 * ONE);
    }

    function test_cancelOrders_batch_andPaging() public {
        uint256[] memory ids = new uint256[](5);
        for (uint256 i; i < 5; ++i) {
            ids[i] = _placeVault(ONE, 1e6, 0);
        }
        uint256 bobId;
        vm.prank(bob);
        bobId = router.placeOrder(address(stock), 1, 1, 0, 0, SellRouter.Account.Wallet, SellRouter.Account.Wallet);
        assertEq(router.openOrderCountAll(), 6);

        uint256[] memory two = new uint256[](2);
        (two[0], two[1]) = (ids[1], ids[3]);
        vm.prank(alice);
        router.cancelOrders(two);
        assertEq(router.openOrderCount(alice), 3);
        (uint256[] memory page, SellRouter.Order[] memory list) = router.openOrdersOf(alice, 0, 2);
        assertEq(page.length, 2);
        assertEq(list[0].owner, alice);
        (uint256[] memory rest,) = router.openOrdersOf(alice, 2, 10);
        assertEq(rest.length, 1);
        (uint256[] memory none,) = router.openOrdersOf(alice, 5, 10);
        assertEq(none.length, 0);
        // Every open id appears exactly once across the pages.
        uint256 seen;
        for (uint256 i; i < 2; ++i) seen += page[i];
        seen += rest[0];
        assertEq(seen, ids[0] + ids[2] + ids[4]);
        (uint256[] memory all,) = router.openOrders(0, 100);
        assertEq(all.length, 4);
        bool hasBob;
        for (uint256 i; i < all.length; ++i) if (all[i] == bobId) hasBob = true;
        assertTrue(hasBob);
        vm.expectRevert(SellRouter.PageTooLarge.selector);
        router.openOrders(0, 101);
        // Someone else's id in the batch: the whole batch is refused.
        uint256[] memory mixed = new uint256[](2);
        (mixed[0], mixed[1]) = (ids[0], bobId);
        vm.prank(alice);
        vm.expectRevert(SellRouter.NotOrderOwner.selector);
        router.cancelOrders(mixed);
    }

    // ------------------------------------------------------------------ balance, collateral, approvals

    function test_fill_collateralLocked_waitsUntilUnlocked() public {
        uint256 id = _placeVault(5 * ONE, 1e6, 0);
        vm.prank(alice);
        vault.addCollateral(address(stock), 8 * ONE); // 2 free left
        (, SellRouter.FillCheck why,) = router.canFill(id);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.InsufficientBalance));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(EmployeeVault.ExceedsFreeBalance.selector, 2 * ONE));
        router.fillOrder(id);
        assertEq(vault.collateralOf(address(stock)), 8 * ONE, "collateral untouched");
        vm.prank(alice);
        vault.removeCollateral(address(stock), 3 * ONE);
        vm.prank(keeper);
        router.fillOrder(id);
        assertEq(vault.idleOf(address(stock)), 0);
        assertEq(vault.collateralOf(address(stock)), 5 * ONE);
    }

    function test_fill_routerSwitchedOffAfterPlacing() public {
        uint256 id = _placeVault(ONE, 1e6, 0);
        vm.prank(alice);
        vault.setSellRouter(address(router), false);
        (, SellRouter.FillCheck why,) = router.canFill(id);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.RouterNotApproved));
        vm.prank(keeper);
        vm.expectRevert(EmployeeVault.NotSellRouter.selector);
        router.fillOrder(id);
    }

    function test_fill_walletOrder_exactAllowance() public {
        vm.prank(demoAdmin);
        stock.mint(alice, 2 * ONE);
        uint256 id = _place(2 * ONE, 300e6, 0, 0, SellRouter.Account.Wallet, SellRouter.Account.Vault);
        (, SellRouter.FillCheck why,) = router.canFill(id);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.InsufficientAllowance));
        vm.prank(keeper);
        vm.expectRevert();
        router.fillOrder(id);
        vm.prank(alice);
        stock.approve(address(router), 2 * ONE);
        (bool ok,,) = router.canFill(id);
        assertTrue(ok);
        vm.prank(keeper);
        uint256 out = router.fillOrder(id);
        assertEq(stock.balanceOf(alice), 0);
        assertEq(stock.allowance(alice, address(router)), 0);
        assertEq(usdc.balanceOf(address(vault)), out);
        assertEq(vault.idleOf(address(stock)), 10 * ONE, "vault stock untouched by a wallet order");
        _assertRouterEmpty(router);
    }

    function test_fill_walletOrder_insufficientBalance() public {
        uint256 id = _place(ONE, 300e6, 0, 0, SellRouter.Account.Wallet, SellRouter.Account.Wallet);
        vm.prank(alice);
        stock.approve(address(router), ONE);
        (, SellRouter.FillCheck why,) = router.canFill(id);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.InsufficientBalance));
    }

    /// Orders can add up to more than the balance: the first fills, the next waits (authorization, not reservation).
    function test_fill_overlappingOrders() public {
        uint256 a = _placeVault(7 * ONE, 1e6, 0);
        uint256 b = _placeVault(7 * ONE, 1e6, 0);
        vm.prank(keeper);
        router.fillOrder(a);
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(EmployeeVault.ExceedsFreeBalance.selector, 3 * ONE));
        router.fillOrder(b);
        assertEq(uint8(_status(b)), uint8(SellRouter.Status.Open));
    }

    function test_canFill_reasons_noOrder_notOpen() public {
        (bool ok, SellRouter.FillCheck why,) = router.canFill(42);
        assertFalse(ok);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.NoOrder));
        uint256 id = _placeVault(ONE, 1e6, 0);
        vm.prank(alice);
        router.cancelOrder(id);
        (, why,) = router.canFill(id);
        assertEq(uint8(why), uint8(SellRouter.FillCheck.NotOpen));
        assertEq(router.limitUsdcOut(42), 0);
        vm.expectRevert(abi.encodeWithSelector(SellRouter.NotOpen.selector, SellRouter.Status.None));
        router.minUsdcOutFor(42, keeper);
    }

    /// The limit is a total rounded up: the owner never gets less than amount * price.
    function test_limit_roundsUp_18decimals() public {
        EmployeeVault v = vault;
        vm.prank(demoAdmin);
        eth.mint(alice, 1e18);
        vm.startPrank(alice);
        eth.approve(address(v), 1e18);
        v.depositStock(address(eth), 1e18);
        uint256 id = router.placeOrder(address(eth), 1, 1, 0, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.stopPrank();
        assertEq(router.limitUsdcOut(id), 1, "1 wei at 1 unit per token rounds up to 1");
    }
}
