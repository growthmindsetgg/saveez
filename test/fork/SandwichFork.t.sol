// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// AUDIT M-01 regression on a fork of Robinhood Chain mainnet: the real deployment logic and the real
// Uniswap v3 TOKEN/USDG pools with their real fees and liquidity. An attacker who front-runs a victim's due
// recurring buy and triggers it inside its own transaction must be refused (SipRouter: only the user, the
// keeper or an executor the user approved may trigger) at every front-run size, while the user's own trigger
// of the same plan, in the same state, fills. The keeper's trigger is bounded by its 1% cap (delta audit
// D-C-02): it fills at or above its capped floor or reverts on slippage. Read only: nothing is sent.
//
//   $env:FOUNDRY_PROFILE="fork"; forge test --match-contract SandwichFork -vv

import {console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RobinhoodForkBase} from "./RobinhoodForkBase.sol";
import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";
import {SipRouter} from "../../src/SipRouter.sol";
import {UniswapV3SwapAdapter} from "../../src/adapters/UniswapV3SwapAdapter.sol";

interface IPoolLike {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes calldata data)
        external
        returns (int256, int256);
}

contract ForkSandwicher {
    uint160 internal constant MIN_SQRT_RATIO = 4295128739;
    uint160 internal constant MAX_SQRT_RATIO = 1461446703485210103287273052203988822378723970342;
    address internal pool;

    function attack(SipRouter router, address pool_, address usdg, address stock, address victim, uint256 x) external {
        pool = pool_;
        bool cashIs0 = IPoolLike(pool_).token0() == usdg;
        IPoolLike(pool_).swap(address(this), cashIs0, int256(x), cashIs0 ? MIN_SQRT_RATIO + 1 : MAX_SQRT_RATIO - 1, "");
        router.executePlan(victim, stock);
        uint256 bal = IERC20(stock).balanceOf(address(this));
        IPoolLike(pool_).swap(address(this), !cashIs0, int256(bal), !cashIs0 ? MIN_SQRT_RATIO + 1 : MAX_SQRT_RATIO - 1, "");
    }

    function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        require(msg.sender == pool, "pool only");
        if (a0 > 0) IERC20(IPoolLike(pool).token0()).transfer(msg.sender, uint256(a0));
        if (a1 > 0) IERC20(IPoolLike(pool).token1()).transfer(msg.sender, uint256(a1));
    }
}

contract SandwichForkTest is RobinhoodForkBase {
    DeployRobinhood.Deployed internal d;
    address internal keeper = makeAddr("keeper");

    function setUp() public {
        _fork();
        d = script.deploy(_config(makeAddr("treasury"), 15, keeper));
    }

    /// AAPL (deep 0.05% pool), MSTR (thin 1% pool), NVDA (deepest) and SPY (USDG is token1) at 20, 100, 1,000
    /// and 10,000 USDG per buy, against 12 front-run sizes from 100 to 1,000,000 USDG. One test per asset so each
    /// finishes well inside the public RPC's ~10 minute state window.
    function test_fork_sandwich_M01_closed_AAPL() public {
        _matrix("AAPL");
    }

    function test_fork_sandwich_M01_closed_MSTR() public {
        _matrix("MSTR");
    }

    function test_fork_sandwich_M01_closed_NVDA() public {
        _matrix("NVDA");
    }

    function test_fork_sandwich_M01_closed_SPY() public {
        _matrix("SPY");
    }

    function _matrix(string memory symbol) internal {
        uint256[4] memory sizes = [uint256(20), 100, 1000, 10_000];
        for (uint256 s; s < sizes.length; ++s) {
            _case(cfg[_idx(symbol)], sizes[s] * U);
        }
    }

    function _case(DeployRobinhood.AssetCfg memory c, uint256 amount) internal {
        _freshFeed(c.feed);
        address victim = _victim(c.symbol, c.token, amount);

        // Positive control: the user's own trigger of this very plan, in this very state, fills (10% plan).
        uint256 snap = vm.snapshotState();
        vm.prank(victim);
        uint256 honest = d.router.executePlan(victim, c.token);
        vm.revertToState(snap);
        assertGt(honest, 0, "user fill");
        // The keeper's trigger is capped at 1% below the oracle after the pool fee, whatever the plan says.
        uint256 floor = d.priceGuard.minOut(c.token, amount - (amount * 15) / 10_000, d.router.keeperMaxSlippageBps());
        snap = vm.snapshotState();
        vm.prank(keeper);
        string memory keeperRun;
        try d.router.executePlan(victim, c.token) returns (uint256 got) {
            assertGe(got, floor, "keeper fill at or above its capped floor");
            keeperRun = "filled";
        } catch (bytes memory reason) {
            assertEq(bytes4(reason), UniswapV3SwapAdapter.SlippageExceeded.selector, "keeper refused on slippage");
            keeperRun = "refused on price (1% cap)";
        }
        vm.revertToState(snap);

        uint256 refused = _search(c.pool, c.token, victim);
        vm.clearMockedCalls();
        assertEq(refused, 12, "every front-run size must be refused");
        console2.log(
            string.concat(
                c.symbol,
                " buy ",
                vm.toString(amount / U),
                " USDG | attacker trigger refused (NotExecutor) at ",
                vm.toString(refused),
                "/12 front-run sizes | user fill ",
                vm.toString(honest),
                " | keeper run (real weekend feed) ",
                keeperRun
            )
        );
    }

    function _victim(string memory symbol, address token, uint256 amount) internal returns (address victim) {
        victim = makeAddr(string.concat("victim-", symbol, vm.toString(amount)));
        _fund(victim, amount * 3);
        vm.startPrank(victim);
        USDG.approve(address(d.router), type(uint256).max);
        // 10% (the contract's cap): the widest floor a user can choose, so the control fills even on a weekend
        // with the pool away from Friday's frozen feed, and the attacker gets the most room. Still refused.
        d.router.setPlan(token, uint96(amount), 7 days, 1000, 0, 52);
        vm.stopPrank();
    }

    /// @return refused how many front-run sizes reverted with exactly SipRouter.NotExecutor
    function _search(address pool, address token, address victim) internal returns (uint256 refused) {
        uint256[12] memory grid =
            [uint256(100), 300, 1000, 3000, 10_000, 30_000, 60_000, 100_000, 200_000, 400_000, 700_000, 1_000_000];
        for (uint256 g; g < grid.length; ++g) {
            uint256 snap = vm.snapshotState();
            ForkSandwicher bot = new ForkSandwicher();
            _fund(address(bot), grid[g] * U);
            try bot.attack(d.router, pool, address(USDG), token, victim, grid[g] * U) {
                revert("attacker triggered the victim's buy");
            } catch (bytes memory reason) {
                assertEq(reason, abi.encodeWithSelector(SipRouter.NotExecutor.selector), "refused for the right reason");
                refused++;
            }
            vm.revertToState(snap);
        }
    }
}
