// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ISwapAdapter} from "../../src/interfaces/IAdapters.sol";
import {MockSwapAdapter, MockStockToken} from "../../src/mocks/Mocks.sol";

/// @dev TEST ONLY. USDC-like token with an issuer blacklist (Circle USDC has one).
contract BlacklistUSDC is ERC20 {
    mapping(address => bool) public blacklisted;

    constructor() ERC20("Blacklistable USD", "bUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlacklisted(address who, bool b) external {
        blacklisted[who] = b;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blacklisted[from] && !blacklisted[to], "blacklisted");
        super._update(from, to, value);
    }
}

/// @dev TEST ONLY. USDC-like token whose transfer returns false (instead of reverting) to a refused address.
contract FalseReturnUSDC is ERC20 {
    mapping(address => bool) public refused;

    constructor() ERC20("False USD", "fUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setRefused(address who, bool b) external {
        refused[who] = b;
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        if (refused[to]) return false;
        return super.transfer(to, value);
    }
}

/// @dev TEST ONLY. Chainlink L2 sequencer uptime feed: answer 0 = up, 1 = down; startedAt = when that status began.
contract MockSequencerFeed {
    int256 public answer;
    uint256 public startedAt;

    constructor(int256 answer_, uint256 startedAt_) {
        set(answer_, startedAt_);
    }

    function set(int256 answer_, uint256 startedAt_) public {
        answer = answer_;
        startedAt = startedAt_;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, answer, startedAt, startedAt, 1);
    }
}

/// @dev TEST ONLY. Exchange that fills `lossBps` below the oracle price (a pool trading under the feed).
contract LossySwapAdapter is ISwapAdapter {
    MockSwapAdapter public immutable fair;
    IERC20 public immutable usdc;
    uint16 public lossBps;

    constructor(MockSwapAdapter fair_, IERC20 usdc_) {
        fair = fair_;
        usdc = usdc_;
    }

    function setLossBps(uint16 b) external {
        lossBps = b;
    }

    function swapExactUsdcForStock(address stock, uint256 usdcIn, uint256 minStockOut, address to)
        external
        returns (uint256 stockOut)
    {
        stockOut = (fair.quote(stock, usdcIn) * (10_000 - lossBps)) / 10_000;
        require(stockOut >= minStockOut, "slippage");
        usdc.transferFrom(msg.sender, address(this), usdcIn);
        MockStockToken(stock).mint(to, stockOut);
    }
}