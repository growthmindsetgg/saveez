// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ISwapAdapter, ISellAdapter} from "../interfaces/IAdapters.sol";

interface IUniswapV3Factory {
    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool);
}

interface IUniswapV3Pool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function fee() external view returns (uint24);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1);
}

/// @title UniswapV3SwapAdapter
/// @notice REAL exchange adapter for Robinhood Chain. Buys a stock or ETF token with the cash token (USDG), and
/// sells it back for USDG, directly in its Uniswap v3 TOKEN/USDG pool. No owner, no settings, holds no funds
/// between calls.
///
/// Every pool is looked up in the canonical Uniswap v3 factory (`getPool(stock, cash, fee)`) in the
/// constructor, so only pools that factory created can ever be used, and the list is fixed forever.
/// The swap callback pays only the pool of the swap in progress (a transient slot set just before
/// `pool.swap` and cleared right after), only in the token that swap sells (USDG for a buy, the stock for a
/// sale), only on that token's side of the pool, once, and never more than the amount of that swap. A swap in
/// either direction cannot start while another one is in progress.
///
/// Price protection is the caller's minimum (`minStockOut` for buys: for recurring buys PriceGuard.minOut,
/// derived from a fresh Chainlink price and the plan's slippage; `minUsdcOut` for sales: SellRouter passes the
/// larger of the order's limit and PriceGuard.minUsdcOut). The pool is swapped with the extreme price limit and
/// any partial fill reverts, so the whole amount is either swapped at or above the minimum or not at all.
contract UniswapV3SwapAdapter is ISwapAdapter, ISellAdapter {
    using SafeERC20 for IERC20;

    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;

    /// The cash token every buy is paid in (USDG on Robinhood Chain). Named `usdc` so the ABI the app
    /// and the other contracts use stays unchanged.
    IERC20 public immutable usdc;
    /// The canonical Uniswap v3 factory every pool was taken from.
    address public immutable factory;
    mapping(address stock => address pool) public poolOf;
    mapping(address stock => uint24 fee) public feeOf;

    address private transient _activePool;
    uint256 private transient _maxOwed;
    /// The token the swap in progress pays the pool with, and whether it is the pool's token0.
    address private transient _payToken;
    bool private transient _payIsToken0;

    error LengthMismatch();
    error NoPool(address stock);
    error BadPool(address stock);
    error NotActivePool();
    error Reentrancy();
    error BadCallback();
    error SlippageExceeded(uint256 out, uint256 minOut);
    error PartialFill();

    /// @param usdc_ the cash token (USDG)
    /// @param factory_ the canonical Uniswap v3 factory
    /// @param stocks the tokens that can be bought
    /// @param fees the fee tier of each token's TOKEN/cash pool (100, 500, 3000 or 10000)
    constructor(IERC20 usdc_, address factory_, address[] memory stocks, uint24[] memory fees) {
        if (stocks.length != fees.length) revert LengthMismatch();
        usdc = usdc_;
        factory = factory_;
        for (uint256 i; i < stocks.length; ++i) {
            address pool = IUniswapV3Factory(factory_).getPool(stocks[i], address(usdc_), fees[i]);
            if (pool == address(0)) revert NoPool(stocks[i]);
            address t0 = IUniswapV3Pool(pool).token0();
            address t1 = IUniswapV3Pool(pool).token1();
            bool pair = (t0 == address(usdc_) && t1 == stocks[i]) || (t1 == address(usdc_) && t0 == stocks[i]);
            if (!pair || IUniswapV3Pool(pool).fee() != fees[i]) revert BadPool(stocks[i]);
            poolOf[stocks[i]] = pool;
            feeOf[stocks[i]] = fees[i];
        }
    }

    function swapExactUsdcForStock(address stock, uint256 usdcIn, uint256 minStockOut, address to)
        external
        returns (uint256 stockOut)
    {
        if (_activePool != address(0)) revert Reentrancy();
        address pool = poolOf[stock];
        if (pool == address(0)) revert NoPool(stock);
        usdc.safeTransferFrom(msg.sender, address(this), usdcIn);

        stockOut = _swap(pool, address(usdc), usdcIn, to);
        if (stockOut < minStockOut) revert SlippageExceeded(stockOut, minStockOut);
    }

    /// @notice Sell direction: pulls exactly `stockIn` of `stock` from the caller, swaps all of it in the stock's
    /// pool and sends the USDG to `to`. Reverts on a partial fill or when `to` would get less than `minUsdcOut`.
    function swapExactStockForUsdc(address stock, uint256 stockIn, uint256 minUsdcOut, address to)
        external
        returns (uint256 usdcOut)
    {
        if (_activePool != address(0)) revert Reentrancy();
        address pool = poolOf[stock];
        if (pool == address(0)) revert NoPool(stock);
        IERC20(stock).safeTransferFrom(msg.sender, address(this), stockIn);
        usdcOut = _swap(pool, stock, stockIn, to);
        if (usdcOut < minUsdcOut) revert SlippageExceeded(usdcOut, minUsdcOut);
    }

    /// @dev Exact-input swap of `amountIn` of `tokenIn` (already held here) in `pool`, output to `to`.
    function _swap(address pool, address tokenIn, uint256 amountIn, address to) internal returns (uint256 amountOut) {
        if (amountIn == 0 || amountIn > uint256(type(int256).max)) revert PartialFill();
        bool zeroForOne = IUniswapV3Pool(pool).token0() == tokenIn;
        _activePool = pool;
        _maxOwed = amountIn;
        _payToken = tokenIn;
        _payIsToken0 = zeroForOne;
        (int256 amount0, int256 amount1) = IUniswapV3Pool(pool).swap(
            to, zeroForOne, int256(amountIn), zeroForOne ? MIN_SQRT_RATIO + 1 : MAX_SQRT_RATIO - 1, ""
        );
        _activePool = address(0);
        _maxOwed = 0;
        _payToken = address(0);
        _payIsToken0 = false;

        (int256 paid, int256 received) = zeroForOne ? (amount0, amount1) : (amount1, amount0);
        if (paid != int256(amountIn) || received >= 0) revert PartialFill();
        amountOut = uint256(-received);
    }

    /// @dev Called by the pool during `swap` to collect what is sold (USDG on a buy, the stock on a sale). Only the
    /// pool of the swap in progress may call, it is paid only in that token, only what it reports owed on that
    /// token's side, once, and at most the amount being swapped.
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata) external {
        if (msg.sender != _activePool) revert NotActivePool();
        int256 owed = _payIsToken0 ? amount0Delta : amount1Delta;
        if (owed <= 0 || uint256(owed) > _maxOwed) revert BadCallback();
        _maxOwed = 0; // one payment per swap
        IERC20(_payToken).safeTransfer(msg.sender, uint256(owed));
    }
}
