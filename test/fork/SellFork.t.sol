// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Selling on a fork of Robinhood Chain mainnet: the REAL deployment logic (script/DeployRobinhood.s.sol), the real
// stock tokens, Chainlink feeds and Uniswap v3 TOKEN/USDG pools. A market sell from the vault and from the wallet,
// and a limit order filled by the keeper (refused while the keeper's 1% cap is not met, refused for a stranger).
// Read only: nothing is sent.
//
// Stock feeds freeze over weekends and holidays, so like the other fork tests the feed is given the pool's own mid
// price with a fresh timestamp (_feedAtPool): weekday conditions whatever day the test runs.
//
//   $env:FOUNDRY_PROFILE="fork"; forge test --match-path "test/fork/*Sell*" -vv

import {console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RobinhoodForkBase, IFeedRounds} from "./RobinhoodForkBase.sol";
import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";
import {EmployeeVault} from "../../src/EmployeeVault.sol";
import {SellRouter} from "../../src/SellRouter.sol";
import {UniswapV3SwapAdapter} from "../../src/adapters/UniswapV3SwapAdapter.sol";

contract SellForkTest is RobinhoodForkBase {
    DeployRobinhood.Deployed internal d;
    address internal treasury = makeAddr("treasury");
    address internal alice = makeAddr("alice");
    address internal keeper = makeAddr("keeper");
    address internal attacker = makeAddr("attacker");

    function setUp() public {
        _fork();
        d = script.deploy(_config(treasury, 15, keeper));
        _fund(alice, 10_000 * U);
        vm.prank(alice);
        USDG.approve(address(d.router), type(uint256).max);
    }

    /// One-time buy (free) of `usdgIn` into alice's vault through the real pool; returns the tokens bought.
    function _buyIntoVault(DeployRobinhood.AssetCfg memory a, uint256 usdgIn) internal returns (uint256 got) {
        uint256 minOut = d.priceGuard.minOut(a.token, usdgIn, 100);
        vm.prank(alice);
        got = d.router.invest(a.token, usdgIn, minOut);
        assertGt(got, 0);
    }

    function test_fork_wiring() public view {
        assertEq(address(d.sellRouter.sellAdapter()), address(d.swapAdapter));
        assertEq(address(d.sellRouter.priceGuard()), address(d.priceGuard));
        assertEq(address(d.sellRouter.factory()), address(d.factory));
        assertEq(address(d.sellRouter.usdc()), address(USDG));
        assertEq(d.sellRouter.keeper(), keeper);
        assertEq(d.sellRouter.keeperMaxSlippageBps(), 100);
    }

    /// AAPL: buy into the vault, then sell half at market back to the wallet on the real 0.05% pool.
    function test_fork_marketSell_vaultToWallet_AAPL() public {
        DeployRobinhood.AssetCfg memory a = cfg[_idx("AAPL")];
        _feedAtPool(a);
        uint256 got = _buyIntoVault(a, 1000 * U);
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(alice));
        vm.prank(alice);
        vault.setSellRouter(address(d.sellRouter), true);

        uint256 half = got / 2;
        uint256 floor = d.priceGuard.minUsdcOut(a.token, half, 100);
        uint256 before = USDG.balanceOf(alice);
        vm.prank(alice);
        uint256 out = d.sellRouter.sell(a.token, half, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        assertGe(out, floor, "at least oracle - pool fee - 1%");
        assertEq(USDG.balanceOf(alice) - before, out);
        assertEq(vault.idleOf(a.token), got - half);
        assertEq(IERC20(a.token).balanceOf(address(d.sellRouter)), 0);
        assertEq(USDG.balanceOf(address(d.sellRouter)), 0);
        assertEq(IERC20(a.token).balanceOf(address(d.swapAdapter)), 0);
        console2.log(string.concat("AAPL market sell: ", vm.toString(half), " tokens -> ", vm.toString(out), " USDG units (floor ", vm.toString(floor), ")"));
    }

    /// SPY (USDG is token1 in its pool): sell from the wallet straight into the vault, exact allowance.
    function test_fork_marketSell_walletToVault_SPY() public {
        DeployRobinhood.AssetCfg memory a = cfg[_idx("SPY")];
        _feedAtPool(a);
        uint256 got = _buyIntoVault(a, 500 * U);
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(alice));
        vm.prank(alice);
        vault.withdraw(a.token, got, alice); // now the tokens are in the wallet
        vm.startPrank(alice);
        IERC20(a.token).approve(address(d.sellRouter), got);
        uint256 out = d.sellRouter.sell(a.token, got, 100, 0, SellRouter.Account.Wallet, SellRouter.Account.Vault);
        vm.stopPrank();
        assertGe(out, d.priceGuard.minUsdcOut(a.token, got, 100));
        assertEq(USDG.balanceOf(address(vault)), out);
        assertEq(IERC20(a.token).balanceOf(alice), 0);
        assertEq(IERC20(a.token).allowance(alice, address(d.sellRouter)), 0);
    }

    /// NVDA limit order (near-zero limit, 10% allowed), filled by the keeper on the real pool. While the oracle sits
    /// 5% above the pool the keeper is refused (its 1% cap binds whatever the limit says); a stranger is always
    /// refused; at weekday conditions the keeper fills and the USDG lands in the vault.
    function test_fork_limitOrder_filledByKeeper_NVDA() public {
        DeployRobinhood.AssetCfg memory a = cfg[_idx("NVDA")];
        int256 mid = _feedAtPool(a);
        uint256 got = _buyIntoVault(a, 1000 * U);
        EmployeeVault vault = EmployeeVault(d.factory.vaultOf(alice));
        vm.startPrank(alice);
        vault.setSellRouter(address(d.sellRouter), true);
        // Limit: 97% of the pool price, in USDG units per whole token (feed has 8 decimals, USDG 6).
        uint128 limit = uint128(uint256(mid) * 97 / 10_000);
        uint256 id = d.sellRouter.placeOrder(
            a.token, uint128(got), limit, 1000, uint40(block.timestamp + 7 days), SellRouter.Account.Vault, SellRouter.Account.Vault
        );
        vm.stopPrank();

        vm.prank(attacker);
        vm.expectRevert(SellRouter.NotExecutor.selector);
        d.sellRouter.fillOrder(id);

        // Oracle 5% above the pool: the keeper's floor (oracle - fee - 1%) is out of the pool's reach.
        (uint80 r,, uint256 st,, uint80 ar) = IFeedRounds(a.feed).latestRoundData();
        vm.mockCall(
            a.feed, abi.encodeWithSelector(IFeedRounds.latestRoundData.selector), abi.encode(r, mid * 105 / 100, st, block.timestamp, ar)
        );
        (bool ok, SellRouter.FillCheck why,) = d.sellRouter.canFill(id);
        assertTrue(ok, string.concat("canFill reason ", vm.toString(uint256(why))));
        vm.prank(keeper);
        vm.expectRevert();
        d.sellRouter.fillOrder(id);
        assertEq(uint8(d.sellRouter.getOrder(id).status), uint8(SellRouter.Status.Open));

        _feedAtPool(a);
        uint256 floor = d.sellRouter.minUsdcOutFor(id, keeper);
        assertGe(floor, d.sellRouter.limitUsdcOut(id));
        vm.prank(keeper);
        uint256 out = d.sellRouter.fillOrder(id);
        assertGe(out, floor);
        assertEq(USDG.balanceOf(address(vault)), out);
        assertEq(USDG.balanceOf(keeper), 0, "proceeds never go to the keeper");
        assertEq(vault.idleOf(a.token), 0);
        assertEq(uint8(d.sellRouter.getOrder(id).status), uint8(SellRouter.Status.Filled));
        console2.log(string.concat("NVDA limit fill by keeper: ", vm.toString(out), " USDG units (floor ", vm.toString(floor), ")"));
    }
}
