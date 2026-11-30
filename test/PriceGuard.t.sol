// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {BaseTest} from "./Base.t.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {IPriceAdapter} from "../src/interfaces/IAdapters.sol";
import {MockSequencerFeed} from "./mocks/TestFeeds.sol";

/// PriceGuard (audit L-06): per-asset price age, sequencer uptime with a 1 hour grace period, on-chain minimum.
contract PriceGuardTest is BaseTest {
    function test_constructor_requiresAnAgePerAsset() public {
        address[] memory tokens = new address[](1);
        uint32[] memory ages = new uint32[](1);
        tokens[0] = address(stock);
        try new PriceGuard(
            IPriceAdapter(address(priceAdapter)), IERC20Metadata(address(usdc)), tokens, ages, new uint24[](1), address(0)
        ) returns (PriceGuard) {
            revert("expected the constructor to revert");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(PriceGuard.BadMaxPriceAge.selector, address(stock)));
        }
        try new PriceGuard(
            IPriceAdapter(address(priceAdapter)),
            IERC20Metadata(address(usdc)),
            tokens,
            new uint32[](2),
            new uint24[](1),
            address(0)
        ) returns (PriceGuard) {
            revert("expected the constructor to revert");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(PriceGuard.LengthMismatch.selector));
        }
        try new PriceGuard(
            IPriceAdapter(address(priceAdapter)),
            IERC20Metadata(address(usdc)),
            tokens,
            new uint32[](1),
            new uint24[](2),
            address(0)
        ) returns (PriceGuard) {
            revert("expected the constructor to revert");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(PriceGuard.LengthMismatch.selector));
        }
    }

    function test_unconfiguredAsset_isRefused() public {
        PriceGuard g = _newGuard(1 hours, 1 hours, address(0));
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.NoMaxPriceAge.selector, address(usdc)));
        g.checkedPrice(address(usdc));
    }

    function test_age_limitIsInclusive_perAsset() public {
        PriceGuard g = _newGuard(26 hours, 2 hours, address(0));
        (,,, uint256 at,) = feed.latestRoundData();
        vm.warp(at + 2 hours);
        g.checkedPrice(address(eth)); // exactly 2 h: accepted
        vm.warp(at + 2 hours + 1);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, address(eth), at));
        g.checkedPrice(address(eth));
        g.checkedPrice(address(stock));
        vm.warp(at + 26 hours + 1);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.StalePrice.selector, address(stock), at));
        g.checkedPrice(address(stock));
        (bool ok, uint256 updatedAt, uint32 maxAge, bool seqOk) = g.priceStatus(address(stock));
        assertFalse(ok);
        assertEq(updatedAt, at);
        assertEq(maxAge, 26 hours);
        assertTrue(seqOk);
    }

    function test_minOut_isOracleQuoteMinusSlippage() public {
        PriceGuard g = _newGuard(26 hours, 2 hours, address(0));
        uint256 q = g.quote(address(stock), 350 * U);
        assertEq(q, 1 * S, "350 USDC buys one 350 USD token");
        assertEq(g.minOut(address(stock), 350 * U, 100), (1 * S * 9900) / 10_000);
        assertEq(g.minOut(address(eth), 3500 * U, 0), 1e18);
    }

    function test_sequencer_down_grace_invalidRound() public {
        MockSequencerFeed seq = new MockSequencerFeed(0, block.timestamp - 1 days);
        PriceGuard g = _newGuard(type(uint32).max, type(uint32).max, address(seq));
        g.checkSequencer();
        g.checkedPrice(address(stock));

        seq.set(1, block.timestamp - 1 days); // down
        vm.expectRevert(PriceGuard.SequencerDown.selector);
        g.checkedPrice(address(stock));
        vm.expectRevert(PriceGuard.SequencerDown.selector);
        g.minOut(address(stock), 100 * U, 100);

        seq.set(0, 0); // no valid round
        vm.expectRevert(PriceGuard.SequencerDown.selector);
        g.checkSequencer();

        seq.set(0, block.timestamp - 1 hours); // exactly one hour after restart: still in the grace period
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.SequencerGracePeriod.selector, block.timestamp - 1 hours));
        g.checkSequencer();
        (bool ok,,, bool seqOk) = g.priceStatus(address(stock));
        assertFalse(ok);
        assertFalse(seqOk);

        vm.warp(block.timestamp + 1);
        g.checkSequencer();
        (ok,,, seqOk) = g.priceStatus(address(stock));
        assertTrue(ok);
        assertTrue(seqOk);
    }

    function test_noSequencerFeed_skipsTheCheck() public {
        PriceGuard g = _newGuard(1 hours, 1 hours, address(0));
        assertEq(g.sequencerUptimeFeed(), address(0));
        g.checkSequencer();
    }

    /// The display quote works on a stale price (one-time buys carry the user's own minimum).
    function test_quote_isUnchecked() public {
        PriceGuard g = _newGuard(1 hours, 1 hours, address(0));
        vm.warp(block.timestamp + 10 days);
        assertGt(g.quote(address(stock), 100 * U), 0);
    }
}
