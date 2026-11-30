// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";

interface IFeedRounds {
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

interface IPoolPrice {
    function token1() external view returns (address);
    function slot0() external view returns (uint160, int24, uint16, uint16, uint16, uint8, bool);
}

/// @notice Shared setup for the Robinhood Chain mainnet fork tests: a local copy (fork) of chain 4663 and the
/// REAL deployment logic (script/DeployRobinhood.s.sol `deploy`). No key, no file written, nothing sent.
///
/// RPC: ROBINHOOD_RPC_URL when set (an archive provider such as Alchemy is best), else the public endpoint,
/// which keeps only about the last 10 minutes of state. To let tests share one fork (and its cache), the
/// fork block is the latest block rounded down to a multiple of FORK_BLOCK_STEP; FORK_BLOCK pins it exactly.
abstract contract RobinhoodForkBase is Test {
    uint256 internal constant U = 1e6; // 1 USDG
    uint256 internal constant FORK_BLOCK_STEP = 600; // about one minute of Robinhood Chain blocks
    string internal constant PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";
    IERC20 internal constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);

    DeployRobinhood internal script;
    DeployRobinhood.AssetCfg[] internal cfg;

    function _fork() internal {
        string memory rpc = vm.envOr("ROBINHOOD_RPC_URL", string(PUBLIC_RPC));
        if (bytes(rpc).length == 0) rpc = PUBLIC_RPC;
        uint256 pinned = vm.envOr("FORK_BLOCK", uint256(0));
        if (pinned == 0) {
            // eth_blockNumber gives the L2 block. Inside a fork `block.number` is the L1 block number
            // (Arbitrum Nitro semantics, which forge applies), so it cannot be used to pin the fork.
            bytes memory raw = vm.rpc(rpc, "eth_blockNumber", "[]"); // big-endian, minimal length
            uint256 latest = uint256(bytes32(raw)) >> (8 * (32 - raw.length));
            pinned = latest - (latest % FORK_BLOCK_STEP);
        }
        vm.createSelectFork(rpc, pinned);
        assertEq(block.chainid, 4663, "not Robinhood Chain");
        script = new DeployRobinhood();
        DeployRobinhood.AssetCfg[] memory list = script.assetList();
        for (uint256 i; i < list.length; ++i) {
            cfg.push(list[i]);
        }
    }

    function _config(address feeRecipient, uint16 sipFee, address keeper)
        internal
        pure
        returns (DeployRobinhood.Config memory c)
    {
        c.feeRecipient = feeRecipient;
        c.fees = DeployRobinhood.Fees(sipFee, 10, 10);
        c.keeper = keeper;
        c.maxPriceAge = 26 hours;
        c.keeperMaxSlippageBps = 100;
    }

    /// USDG for a test account. `deal` writes the balance slot of the USDG proxy directly.
    function _fund(address who, uint256 amount) internal {
        deal(address(USDG), who, amount);
        assertEq(USDG.balanceOf(who), amount, "USDG funding failed");
    }

    /// Stock feeds hold Friday's price over the weekend: pretend the current price was just published
    /// (same answer, fresh timestamp) so recurring-buy paths run whatever the weekday of the fork.
    function _freshFeed(address feed) internal {
        (uint80 r, int256 ans, uint256 st,, uint80 ar) = IFeedRounds(feed).latestRoundData();
        vm.mockCall(
            feed, abi.encodeWithSelector(IFeedRounds.latestRoundData.selector), abi.encode(r, ans, st, block.timestamp, ar)
        );
    }

    /// Weekday conditions for keeper-run buys: the feed publishes the pool's own mid price, just now. On a weekend
    /// the pools drift away from Friday's frozen feed (0.2% to 3.3% on 29 Nov 2026), which would make keeper buys
    /// (capped at 1% below the oracle after the pool fee, delta audit D-C-02) depend on the day the test runs.
    function _feedAtPool(DeployRobinhood.AssetCfg memory a) internal returns (int256 answer) {
        answer = int256(_poolPrice(a));
        (uint80 r,, uint256 st,, uint80 ar) = IFeedRounds(a.feed).latestRoundData();
        vm.mockCall(
            a.feed,
            abi.encodeWithSelector(IFeedRounds.latestRoundData.selector),
            abi.encode(r, answer, st, block.timestamp, ar)
        );
    }

    /// The pool's mid price in USD per whole token, 8 decimals (USDG = 1 USD).
    function _poolPrice(DeployRobinhood.AssetCfg memory a) internal view returns (uint256) {
        (uint160 sqrtPriceX96,,,,,,) = IPoolPrice(a.pool).slot0();
        uint256 sq = IPoolPrice(a.pool).token1() == address(USDG) ? sqrtPriceX96 : (uint256(1) << 192) / sqrtPriceX96;
        // USDG units per token unit = (sq / 2^96)^2; USD per whole token with 8 decimals = that * 1e18 / 1e6 * 1e8.
        return Math.mulDiv(sq * sq, 1e20, uint256(1) << 192);
    }

    function _staleFeed(address feed, uint256 age) internal returns (uint256 at) {
        (uint80 r, int256 ans,,, uint80 ar) = IFeedRounds(feed).latestRoundData();
        at = block.timestamp - age;
        vm.mockCall(feed, abi.encodeWithSelector(IFeedRounds.latestRoundData.selector), abi.encode(r, ans, at, at, ar));
    }

    function _idx(string memory symbol) internal view returns (uint256) {
        for (uint256 i; i < cfg.length; ++i) {
            if (keccak256(bytes(cfg[i].symbol)) == keccak256(bytes(symbol))) return i;
        }
        revert(string.concat("unknown asset ", symbol));
    }
}
