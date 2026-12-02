// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {UniswapV3SwapAdapter} from "../src/adapters/UniswapV3SwapAdapter.sol";
import {MockStockToken, MockUSDC} from "../src/mocks/Mocks.sol";
import {MockCLPool, MockV3Factory} from "./audit/AuditFixes.t.sol";

interface ICallback {
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external;
}

/// @dev A pool registered in the factory that misbehaves in its callback, to prove the adapter's limits.
contract EvilPool {
    enum Mode {
        AskTooMuch,
        AskTwice,
        Reenter,
        TakeLess,
        ReenterSell,
        WrongSide
    }

    address public immutable token0;
    address public immutable token1;
    uint24 public constant fee = 3000;
    Mode public mode;
    address public reenterStock;

    constructor(address a, address b) {
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function setMode(Mode m, address stock) external {
        mode = m;
        reenterStock = stock;
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1)
    {
        int256 inAmt = amountSpecified;
        if (mode == Mode.AskTooMuch) inAmt = amountSpecified + 1;
        if (mode == Mode.TakeLess) inAmt = amountSpecified - 1;
        address tOut = zeroForOne ? token1 : token0;
        IERC20(tOut).transfer(recipient, 1e18);
        (amount0, amount1) = zeroForOne ? (inAmt, -int256(1e18)) : (-int256(1e18), inAmt);
        // Claims the payment on the side it pays out, and reports the side it should be paid on as negative.
        if (mode == Mode.WrongSide) (amount0, amount1) = (amount1, amount0);
        if (mode == Mode.Reenter) {
            UniswapV3SwapAdapter(msg.sender).swapExactUsdcForStock(reenterStock, 1, 0, recipient);
        }
        if (mode == Mode.ReenterSell) {
            UniswapV3SwapAdapter(msg.sender).swapExactStockForUsdc(reenterStock, 1, 0, recipient);
        }
        ICallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        if (mode == Mode.AskTwice) ICallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
    }
}

contract UniswapV3SwapAdapterTest is Test {
    uint256 internal constant U = 1e6;
    MockUSDC internal usdg;
    MockV3Factory internal v3;
    MockStockToken internal stockAbove; // address > cash token: cash is token0
    MockStockToken internal stockBelow; // address < cash token: cash is token1
    MockCLPool internal poolAbove;
    MockCLPool internal poolBelow;
    UniswapV3SwapAdapter internal adapter;
    address internal alice = makeAddr("alice");

    function setUp() public {
        usdg = new MockUSDC();
        v3 = new MockV3Factory();
        for (uint256 i; i < 20 && (address(stockAbove) == address(0) || address(stockBelow) == address(0)); ++i) {
            MockStockToken t = new MockStockToken("Stock", "STK", 18, address(this));
            if (address(t) > address(usdg) && address(stockAbove) == address(0)) stockAbove = t;
            if (address(t) < address(usdg) && address(stockBelow) == address(0)) stockBelow = t;
        }
        require(address(stockAbove) != address(0) && address(stockBelow) != address(0), "need both orderings");
        poolAbove = _pool(stockAbove);
        poolBelow = _pool(stockBelow);
        assertEq(poolAbove.token0(), address(usdg));
        assertEq(poolBelow.token1(), address(usdg));

        address[] memory stocks = new address[](2);
        uint24[] memory fees = new uint24[](2);
        (stocks[0], stocks[1]) = (address(stockAbove), address(stockBelow));
        (fees[0], fees[1]) = (500, 500);
        adapter = new UniswapV3SwapAdapter(IERC20(address(usdg)), address(v3), stocks, fees);

        usdg.mint(alice, 10_000 * U);
        vm.prank(alice);
        usdg.approve(address(adapter), type(uint256).max);
    }

    function _pool(MockStockToken t) internal returns (MockCLPool p) {
        p = new MockCLPool(address(usdg), address(t));
        usdg.mint(address(p), 350_000 * U);
        t.mint(address(p), 1000e18);
        v3.register(address(p));
    }

    function test_constructor_takesPoolsFromTheFactory() public view {
        assertEq(adapter.factory(), address(v3));
        assertEq(adapter.poolOf(address(stockAbove)), address(poolAbove));
        assertEq(adapter.poolOf(address(stockBelow)), address(poolBelow));
        assertEq(adapter.feeOf(address(stockAbove)), 500);
        assertEq(address(adapter.usdc()), address(usdg));
    }

    function test_buy_bothTokenOrders() public {
        MockCLPool[2] memory pools = [poolAbove, poolBelow];
        MockStockToken[2] memory stocks = [stockAbove, stockBelow];
        for (uint256 i; i < 2; ++i) {
            bool cashIs0 = pools[i].token0() == address(usdg);
            uint256 expected = pools[i].quote(cashIs0, 1000 * U);
            vm.prank(alice);
            uint256 got = adapter.swapExactUsdcForStock(address(stocks[i]), 1000 * U, expected, alice);
            assertEq(got, expected);
            assertEq(stocks[i].balanceOf(alice), expected);
            assertEq(usdg.balanceOf(address(adapter)), 0, "adapter keeps nothing");
            assertEq(stocks[i].balanceOf(address(adapter)), 0);
        }
        assertEq(usdg.balanceOf(alice), 8000 * U);
    }

    function test_buy_belowMinimum_reverts() public {
        uint256 expected = poolAbove.quote(true, 1000 * U);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(UniswapV3SwapAdapter.SlippageExceeded.selector, expected, expected + 1));
        adapter.swapExactUsdcForStock(address(stockAbove), 1000 * U, expected + 1, alice);
    }

    function test_unknownStock_reverts() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(UniswapV3SwapAdapter.NoPool.selector, address(0xBEEF)));
        adapter.swapExactUsdcForStock(address(0xBEEF), 1 * U, 0, alice);
    }

    function test_constructor_refusesMissingPoolOrWrongFee() public {
        address[] memory stocks = new address[](1);
        uint24[] memory fees = new uint24[](1);
        stocks[0] = address(stockAbove);
        fees[0] = 3000; // no pool at this tier
        try new UniswapV3SwapAdapter(IERC20(address(usdg)), address(v3), stocks, fees) returns (UniswapV3SwapAdapter) {
            revert("expected the constructor to revert");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(UniswapV3SwapAdapter.NoPool.selector, address(stockAbove)));
        }

        try new UniswapV3SwapAdapter(IERC20(address(usdg)), address(v3), stocks, new uint24[](0)) returns (UniswapV3SwapAdapter) {
            revert("expected the constructor to revert");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(UniswapV3SwapAdapter.LengthMismatch.selector));
        }
    }

    /// A factory that answers with a pool of another pair is refused.
    function test_constructor_refusesPoolOfAnotherPair() public {
        BadFactory bad = new BadFactory(address(poolBelow));
        address[] memory stocks = new address[](1);
        uint24[] memory fees = new uint24[](1);
        stocks[0] = address(stockAbove);
        fees[0] = 500;
        try new UniswapV3SwapAdapter(IERC20(address(usdg)), address(bad), stocks, fees) returns (UniswapV3SwapAdapter) {
            revert("expected the constructor to revert");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(UniswapV3SwapAdapter.BadPool.selector, address(stockAbove)));
        }
    }

    /// Nobody but the pool of the swap in progress can collect cash through the callback, even a real pool.
    function test_callback_refusesStrangersAndIdlePools() public {
        usdg.mint(address(adapter), 5 * U); // stray cash sitting in the adapter
        vm.prank(alice);
        vm.expectRevert(UniswapV3SwapAdapter.NotActivePool.selector);
        adapter.uniswapV3SwapCallback(int256(5 * U), 0, "");
        vm.prank(address(poolAbove));
        vm.expectRevert(UniswapV3SwapAdapter.NotActivePool.selector);
        adapter.uniswapV3SwapCallback(int256(5 * U), 0, "");
    }

    function test_evilPool_cannotOvercharge_doubleCharge_reenter_orPartiallyFill() public {
        EvilPool evil = new EvilPool(address(usdg), address(stockAbove));
        stockAbove.mint(address(evil), 100e18);
        EvilFactory ef = new EvilFactory(address(evil));
        address[] memory stocks = new address[](1);
        uint24[] memory fees = new uint24[](1);
        stocks[0] = address(stockAbove);
        fees[0] = 3000;
        UniswapV3SwapAdapter a = new UniswapV3SwapAdapter(IERC20(address(usdg)), address(ef), stocks, fees);
        vm.prank(alice);
        usdg.approve(address(a), type(uint256).max);

        evil.setMode(EvilPool.Mode.AskTooMuch, address(0));
        vm.prank(alice);
        vm.expectRevert(UniswapV3SwapAdapter.BadCallback.selector);
        a.swapExactUsdcForStock(address(stockAbove), 10 * U, 0, alice);

        evil.setMode(EvilPool.Mode.AskTwice, address(0));
        vm.prank(alice);
        vm.expectRevert(UniswapV3SwapAdapter.BadCallback.selector);
        a.swapExactUsdcForStock(address(stockAbove), 10 * U, 0, alice);

        evil.setMode(EvilPool.Mode.Reenter, address(stockAbove));
        vm.prank(alice);
        vm.expectRevert(UniswapV3SwapAdapter.Reentrancy.selector);
        a.swapExactUsdcForStock(address(stockAbove), 10 * U, 0, alice);

        evil.setMode(EvilPool.Mode.TakeLess, address(0));
        vm.prank(alice);
        vm.expectRevert(UniswapV3SwapAdapter.PartialFill.selector);
        a.swapExactUsdcForStock(address(stockAbove), 10 * U, 0, alice);

        assertEq(usdg.balanceOf(alice), 10_000 * U, "nothing lost");
    }

    // ------------------------------------------------------------------ sell direction

    function test_sell_bothTokenOrders() public {
        MockCLPool[2] memory pools = [poolAbove, poolBelow];
        MockStockToken[2] memory stocks = [stockAbove, stockBelow];
        for (uint256 i; i < 2; ++i) {
            stocks[i].mint(alice, 2e18);
            vm.prank(alice);
            stocks[i].approve(address(adapter), 2e18);
            bool stockIs0 = pools[i].token0() == address(stocks[i]);
            uint256 expected = pools[i].quote(stockIs0, 2e18);
            uint256 before = usdg.balanceOf(alice);
            vm.prank(alice);
            uint256 got = adapter.swapExactStockForUsdc(address(stocks[i]), 2e18, expected, alice);
            assertEq(got, expected);
            assertEq(usdg.balanceOf(alice) - before, expected);
            assertEq(stocks[i].balanceOf(alice), 0, "exactly the amount pulled");
            assertEq(usdg.balanceOf(address(adapter)), 0, "adapter keeps nothing");
            assertEq(stocks[i].balanceOf(address(adapter)), 0);
        }
    }

    function test_sell_belowMinimum_reverts() public {
        stockAbove.mint(alice, 1e18);
        vm.prank(alice);
        stockAbove.approve(address(adapter), 1e18);
        uint256 expected = poolAbove.quote(poolAbove.token0() == address(stockAbove), 1e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(UniswapV3SwapAdapter.SlippageExceeded.selector, expected, expected + 1));
        adapter.swapExactStockForUsdc(address(stockAbove), 1e18, expected + 1, alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(UniswapV3SwapAdapter.NoPool.selector, address(usdg)));
        adapter.swapExactStockForUsdc(address(usdg), 1, 0, alice);
    }

    function test_evilPool_sell_cannotOvercharge_doubleCharge_reenter_wrongSide_orPartiallyFill() public {
        EvilPool evil = new EvilPool(address(usdg), address(stockAbove));
        usdg.mint(address(evil), 100e18); // pays out 1e18 USDG units per swap
        stockAbove.mint(address(evil), 100e18);
        EvilFactory ef = new EvilFactory(address(evil));
        address[] memory stocks = new address[](1);
        uint24[] memory fees = new uint24[](1);
        stocks[0] = address(stockAbove);
        fees[0] = 3000;
        UniswapV3SwapAdapter a = new UniswapV3SwapAdapter(IERC20(address(usdg)), address(ef), stocks, fees);
        stockAbove.mint(alice, 10e18);
        vm.startPrank(alice);
        stockAbove.approve(address(a), type(uint256).max);
        usdg.approve(address(a), type(uint256).max);
        vm.stopPrank();

        EvilPool.Mode[6] memory modes = [
            EvilPool.Mode.AskTooMuch,
            EvilPool.Mode.AskTwice,
            EvilPool.Mode.ReenterSell,
            EvilPool.Mode.Reenter,
            EvilPool.Mode.TakeLess,
            EvilPool.Mode.WrongSide
        ];
        bytes4[6] memory errs = [
            UniswapV3SwapAdapter.BadCallback.selector,
            UniswapV3SwapAdapter.BadCallback.selector,
            UniswapV3SwapAdapter.Reentrancy.selector,
            UniswapV3SwapAdapter.Reentrancy.selector, // a buy cannot start inside a sale
            UniswapV3SwapAdapter.PartialFill.selector,
            UniswapV3SwapAdapter.BadCallback.selector
        ];
        for (uint256 i; i < modes.length; ++i) {
            evil.setMode(modes[i], address(stockAbove));
            vm.prank(alice);
            vm.expectRevert(errs[i]);
            a.swapExactStockForUsdc(address(stockAbove), 1e18, 0, alice);
        }
        // A buy whose pool claims payment on the wrong side is refused too.
        evil.setMode(EvilPool.Mode.WrongSide, address(0));
        vm.prank(alice);
        vm.expectRevert(UniswapV3SwapAdapter.BadCallback.selector);
        a.swapExactUsdcForStock(address(stockAbove), 10 * U, 0, alice);
        // A sale cannot start inside a buy.
        evil.setMode(EvilPool.Mode.ReenterSell, address(stockAbove));
        vm.prank(alice);
        vm.expectRevert(UniswapV3SwapAdapter.Reentrancy.selector);
        a.swapExactUsdcForStock(address(stockAbove), 10 * U, 0, alice);

        assertEq(stockAbove.balanceOf(alice), 10e18, "nothing lost");
        assertEq(usdg.balanceOf(alice), 10_000 * U);
    }
}

contract BadFactory {
    address internal immutable pool;

    constructor(address pool_) {
        pool = pool_;
    }

    function getPool(address, address, uint24) external view returns (address) {
        return pool;
    }
}

contract EvilFactory is BadFactory {
    constructor(address pool_) BadFactory(pool_) {}
}
