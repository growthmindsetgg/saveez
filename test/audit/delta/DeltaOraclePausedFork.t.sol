// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {RobinhoodForkBase} from "../../fork/RobinhoodForkBase.sol";
import {DeployRobinhood} from "../../../script/DeployRobinhood.s.sol";
import {IMorphoOracle} from "../../../src/interfaces/IMorpho.sol";
import {PriceGuard} from "../../../src/PriceGuard.sol";

interface IOraclePausedToken {
    function oraclePaused() external view returns (bool);
}

/// D-C-01 on the real chain (read-only fork, nothing is sent):
///   $env:FOUNDRY_PROFILE="fork"; forge test --match-path "test/audit/delta/*Fork*"; $env:FOUNDRY_PROFILE=$null
/// When a Robinhood token raises `oraclePaused()` (corporate action), the custom Morpho oracle that the SPCX
/// market uses refuses to price it. FIXED: the PriceGuard that SaveEZ deploys now refuses too, so the keeper's
/// recurring buy does not run on the real Uniswap v3 pool while the flag is on, and runs once it drops.
contract DeltaOraclePausedFork is RobinhoodForkBase {
    function test_D_C_01_fork_morphoOracleHonoursPause_priceGuardDoesNot() public {
        // Runs only under the fork profile, so a plain `forge test` stays offline.
        if (keccak256(bytes(vm.envOr("FOUNDRY_PROFILE", string("")))) != keccak256("fork")) {
            vm.skip(true);
            return;
        }
        _fork();
        address keeper = makeAddr("keeper");
        DeployRobinhood.Deployed memory d = script.deploy(_config(makeAddr("fees"), 15, keeper));
        DeployRobinhood.AssetCfg memory spcx = cfg[_idx("SPCX")];

        _feedAtPool(spcx); // weekday conditions: the feed was just updated (at the pool's price)
        assertTrue(d.priceGuard.hasOraclePauseFlag(spcx.token), "the guard found SPCX's flag at deployment");
        assertTrue(d.priceGuard.minOut(spcx.token, 100 * U, 100) > 0, "guard prices SPCX");
        assertTrue(IMorphoOracle(spcx.oracle).price() > 0, "market oracle prices SPCX");

        address alice = makeAddr("alice");
        _fund(alice, 1_000 * U);
        vm.startPrank(alice);
        USDG.approve(address(d.router), type(uint256).max);
        d.router.setPlan(spcx.token, uint96(100 * U), 1 days, 300, 0, 4);
        vm.stopPrank();

        // Robinhood flags a corporate action on the token.
        vm.mockCall(spcx.token, abi.encodeWithSelector(IOraclePausedToken.oraclePaused.selector), abi.encode(true));
        assertTrue(IOraclePausedToken(spcx.token).oraclePaused());

        // The SPCX market's own oracle stops pricing...
        vm.expectRevert();
        IMorphoOracle(spcx.oracle).price();

        // ...and so does SaveEZ's guard: no floor, the keeper's (and the user's) recurring buy is refused.
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, spcx.token));
        d.priceGuard.minOut(spcx.token, 100 * U, 100);
        (bool ok,,,) = d.priceGuard.priceStatus(spcx.token);
        assertFalse(ok, "the app and the keeper see the pause");
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, spcx.token));
        d.router.executePlan(alice, spcx.token);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, spcx.token));
        d.router.executePlan(alice, spcx.token);

        // Flag down: the same slot runs on the real pool.
        vm.mockCall(spcx.token, abi.encodeWithSelector(IOraclePausedToken.oraclePaused.selector), abi.encode(false));
        vm.prank(keeper);
        uint256 out = d.router.executePlan(alice, spcx.token);
        assertGt(out, 0, "recurring buy runs once the token's oracle is back");
    }
}
