// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ISellAdapter, IPriceAdapter} from "../../src/interfaces/IAdapters.sol";

interface IMintable {
    function mint(address to, uint256 amount) external;
}

/// @dev TEST ONLY. Sell exchange that pays the oracle value of the stock, minus `lossBps` (a pool trading below the
/// feed) or plus `gainBps` (a pool trading above it). Pays by minting the mock cash token. Pulls exactly `stockIn`.
contract OracleSellAdapter is ISellAdapter {
    IERC20 public immutable usdc;
    IPriceAdapter public immutable priceAdapter;
    uint16 public lossBps;
    uint16 public gainBps;

    error SlippageExceeded(uint256 out, uint256 minOut);

    constructor(IERC20 usdc_, IPriceAdapter priceAdapter_) {
        usdc = usdc_;
        priceAdapter = priceAdapter_;
    }

    function setEdge(uint16 lossBps_, uint16 gainBps_) external {
        lossBps = lossBps_;
        gainBps = gainBps_;
    }

    function quote(address stock, uint256 stockIn) public view returns (uint256) {
        (uint256 price, uint8 dec,) = priceAdapter.getPrice(stock);
        uint256 v = Math.mulDiv(stockIn, price * 10 ** IERC20Metadata(address(usdc)).decimals(), 10 ** IERC20Metadata(stock).decimals() * 10 ** dec);
        return (v * (10_000 + gainBps - lossBps)) / 10_000;
    }

    function swapExactStockForUsdc(address stock, uint256 stockIn, uint256 minUsdcOut, address to)
        external
        virtual
        returns (uint256 usdcOut)
    {
        usdcOut = quote(stock, stockIn);
        if (usdcOut < minUsdcOut) revert SlippageExceeded(usdcOut, minUsdcOut);
        IERC20(stock).transferFrom(msg.sender, address(this), stockIn);
        IMintable(address(usdc)).mint(to, usdcOut);
    }
}

/// @dev TEST ONLY. A broken exchange: reports the minimum as paid but pays one unit less.
contract LyingSellAdapter is OracleSellAdapter {
    constructor(IERC20 usdc_, IPriceAdapter priceAdapter_) OracleSellAdapter(usdc_, priceAdapter_) {}

    function swapExactStockForUsdc(address stock, uint256 stockIn, uint256 minUsdcOut, address to)
        external
        override
        returns (uint256)
    {
        IERC20(stock).transferFrom(msg.sender, address(this), stockIn);
        if (minUsdcOut > 1) IMintable(address(usdc)).mint(to, minUsdcOut - 1);
        return minUsdcOut;
    }
}

/// @dev TEST ONLY. A broken exchange that pulls less than it was given (leaves stock in the router).
contract ShortPullSellAdapter is OracleSellAdapter {
    constructor(IERC20 usdc_, IPriceAdapter priceAdapter_) OracleSellAdapter(usdc_, priceAdapter_) {}

    function swapExactStockForUsdc(address stock, uint256 stockIn, uint256, address to)
        external
        override
        returns (uint256 usdcOut)
    {
        usdcOut = quote(stock, stockIn);
        IERC20(stock).transferFrom(msg.sender, address(this), stockIn - 1);
        IMintable(address(usdc)).mint(to, usdcOut);
    }
}

interface ITransferHook {
    function onTokenTransfer(address from, address to, uint256 amount) external;
}

/// @dev TEST ONLY. 18-decimal stock token that calls a hook on every transfer (like an ERC-777 / ERC-1363 style
/// token), so tests can try to re-enter SaveEZ in the middle of a sale.
contract HookStockToken is ERC20 {
    address public hook;

    constructor() ERC20("Hook Stock", "HOOK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setHook(address hook_) external {
        hook = hook_;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (hook != address(0) && from != address(0)) ITransferHook(hook).onTokenTransfer(from, to, value);
    }
}

/// @dev TEST ONLY. Sell exchange that calls back into a target during the swap (re-entry attempt), records how the
/// attempt ended, then pays like OracleSellAdapter.
contract ReenteringSellAdapter is OracleSellAdapter {
    address public target;
    bytes public payload;
    bytes public lastRevert;
    bool public attempted;

    constructor(IERC20 usdc_, IPriceAdapter priceAdapter_) OracleSellAdapter(usdc_, priceAdapter_) {}

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
    }

    function swapExactStockForUsdc(address stock, uint256 stockIn, uint256 minUsdcOut, address to)
        external
        override
        returns (uint256 usdcOut)
    {
        if (target != address(0)) {
            attempted = true;
            (bool ok, bytes memory ret) = target.call(payload);
            if (!ok) lastRevert = ret;
        }
        usdcOut = quote(stock, stockIn);
        if (usdcOut < minUsdcOut) revert SlippageExceeded(usdcOut, minUsdcOut);
        IERC20(stock).transferFrom(msg.sender, address(this), stockIn);
        IMintable(address(usdc)).mint(to, usdcOut);
    }
}
