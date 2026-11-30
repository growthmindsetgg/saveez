// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {RobinhoodForkBase} from "./RobinhoodForkBase.sol";
import {FakeRowDeploy} from "./FakeRowDeploy.sol";
import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";
import {PriceGuard} from "../../src/PriceGuard.sol";
import {GiftBox} from "../../src/GiftBox.sol";
import {UniswapV3SwapAdapter} from "../../src/adapters/UniswapV3SwapAdapter.sol";

interface IOraclePaused {
    function oraclePaused() external view returns (bool);
}

/// @dev Anyone can deploy this: same symbol and decimals as the real DELL token.
contract FakeDell is ERC20 {
    constructor() ERC20("Fake Dell", "DELL") {}
}

/// @notice The delta-audit fixes (docs/audit/DELTA-CONTRACTS.md, "Fix status") on a fork of Robinhood Chain
/// mainnet with the REAL deployment logic, real pools and real tokens. Read only: nothing is sent.
///
/// Run with:  $env:FOUNDRY_PROFILE="fork"; forge test --match-contract DeltaFixesFork -vv
contract DeltaFixesForkTest is RobinhoodForkBase {
    DeployRobinhood.Deployed internal d;
    address internal treasury = makeAddr("treasury");
    address internal keeper = makeAddr("keeper");
    address internal alice = makeAddr("alice");

    function setUp() public {
        _fork();
        d = script.deploy(_config(treasury, 15, keeper));
        _fund(alice, 10_000 * U);
        vm.prank(alice);
        USDG.approve(address(d.router), type(uint256).max);
    }

    function _plan(DeployRobinhood.AssetCfg memory a, uint16 slippageBps) internal {
        vm.prank(alice);
        d.router.setPlan(a.token, uint96(50 * U), 7 days, slippageBps, 0, 52);
    }

    /// D-C-01: every one of the 22 tokens answered `oraclePaused()` at deployment, so the guard honours it. With
    /// SPCX's flag raised, recurring buys and gift openings are refused; once it drops they run on the real pool.
    function test_fork_D_C_01_oraclePaused_refusesRouterAndGiftBox() public {
        DeployRobinhood.AssetCfg memory a = cfg[_idx("SPCX")];
        _feedAtPool(a);
        _plan(a, 100);
        address maya = makeAddr("maya");
        address ravi = makeAddr("ravi");
        _fund(maya, 100 * U);
        address[] memory assets = new address[](1);
        uint16[] memory weights = new uint16[](1);
        assets[0] = a.token;
        weights[0] = 10_000;
        vm.startPrank(maya);
        USDG.approve(address(d.giftBox), type(uint256).max);
        uint256 gift = d.giftBox.create(ravi, 50 * uint96(U), uint40(block.timestamp + 30 days), GiftBox.Kind.Fixed, assets, weights);
        vm.stopPrank();

        vm.mockCall(a.token, abi.encodeWithSelector(IOraclePaused.oraclePaused.selector), abi.encode(true));
        bytes memory paused = abi.encodeWithSelector(PriceGuard.OraclePaused.selector, a.token);
        assertFalse(d.router.planView(alice, a.token).priceOk);
        vm.prank(keeper);
        vm.expectRevert(paused);
        d.router.executePlan(alice, a.token);
        vm.prank(ravi);
        vm.expectRevert(paused);
        d.giftBox.open(gift, 100, new address[](0), new uint16[](0));

        vm.mockCall(a.token, abi.encodeWithSelector(IOraclePaused.oraclePaused.selector), abi.encode(false));
        vm.prank(keeper);
        assertGt(d.router.executePlan(alice, a.token), 0);
        vm.prank(ravi);
        d.giftBox.open(gift, 100, new address[](0), new uint16[](0));
    }

    /// D-C-02: a leaked keeper key pushing the real AAPL pool up cannot fill a 10% plan more than 1% below the
    /// oracle (after the pool fee): its trigger reverts, while the user's own trigger still uses the plan's 10%.
    function test_fork_D_C_02_keeperCap_onRealPool() public {
        DeployRobinhood.AssetCfg memory a = cfg[_idx("AAPL")];
        _feedAtPool(a);
        _plan(a, 1000);
        assertEq(d.router.slippageFor(alice, a.token, keeper), 100);
        assertEq(d.router.slippageFor(alice, a.token, alice), 1000);

        // The attacker buys AAPL through the public swap adapter until the pool is 3% above the oracle: past the
        // keeper's 1% cap, well inside the plan's 10%.
        uint256 oracle = _poolPrice(a);
        address attacker = makeAddr("attacker");
        _fund(attacker, 200_000 * U);
        vm.startPrank(attacker);
        USDG.approve(address(d.swapAdapter), type(uint256).max);
        uint256 spent;
        while (_poolPrice(a) < (oracle * 103) / 100) {
            d.swapAdapter.swapExactUsdcForStock(a.token, 1_000 * U, 0, attacker);
            spent += 1_000 * U;
            require(spent < 200_000 * U, "pool did not move");
        }
        vm.stopPrank();
        emit log_named_uint("USDG to push AAPL 3%", spent / U);

        uint256 snap = vm.snapshotState();
        vm.prank(keeper);
        vm.expectPartialRevert(UniswapV3SwapAdapter.SlippageExceeded.selector);
        d.router.executePlan(alice, a.token);
        vm.revertToState(snap);
        vm.prank(alice);
        assertGt(d.router.executePlan(alice, a.token), 0, "the user's own run keeps the plan's 10%");
    }

    /// D-C-07: the 1% fee-tier pools (MSTR, GME, DELL) fill the app's default 1% plan when the pool trades at the
    /// oracle, run by the keeper (capped at 1%). Before the fix the floor ignored the 1% pool fee.
    function test_fork_D_C_07_onePercentPools_fillDefaultPlan() public {
        string[3] memory syms = ["MSTR", "GME", "DELL"];
        for (uint256 i; i < syms.length; ++i) {
            DeployRobinhood.AssetCfg memory a = cfg[_idx(syms[i])];
            assertEq(a.fee, 10_000, a.symbol);
            assertEq(d.priceGuard.poolFeeOf(a.token), 10_000, a.symbol);
            _feedAtPool(a);
            _plan(a, 100);
            vm.prank(keeper);
            uint256 got = d.router.executePlan(alice, a.token);
            uint256 fair = d.router.quoteAtOracle(a.token, 50 * U - (50 * U * 15) / 10_000);
            emit log_named_string("asset", a.symbol);
            emit log_named_uint("  fill vs oracle (bps below)", (fair - got) * 10_000 / fair);
            assertGe(got, (fair * 98_010) / 100_000, string.concat(a.symbol, ": within fee + 1%"));
        }
    }

    /// D-C-04: deploy() refuses a row whose token is a look-alike ERC-20 with the right symbol and decimals.
    function test_fork_D_C_04_deployRefusesLookAlikeToken() public {
        FakeRowDeploy tampered = new FakeRowDeploy();
        DeployRobinhood.AssetCfg memory dell = cfg[_idx("DELL")];
        tampered.setFakeRow(_idx("DELL"), address(new FakeDell()), dell.feed, dell.pool);
        vm.expectRevert(bytes("DELL: token is not a Robinhood stock token"));
        tampered.deploy(_config(treasury, 15, keeper));
    }

    /// D-C-04 / D-C-08: every listed pool clears the depth and USDG floors with margin; logged for the record.
    function test_fork_D_C_08_poolDepths() public {
        for (uint256 i; i < cfg.length; ++i) {
            uint256 depth = script.poolDepthUsdg(cfg[i].pool);
            emit log_named_uint(string.concat(cfg[i].symbol, " USDG for ~2% move"), depth / U);
            assertGe(depth, script.MIN_POOL_DEPTH_USDG(), cfg[i].symbol);
            assertGe(USDG.balanceOf(cfg[i].pool), script.MIN_POOL_USDG(), cfg[i].symbol);
        }
    }
}
