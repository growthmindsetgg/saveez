// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {RobinhoodForkBase} from "./RobinhoodForkBase.sol";
import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";

interface IPriceLike {
    function price() external view returns (uint256);
}

/// @notice Audit L-07 provenance checks of script/DeployRobinhood.s.sol against the live Robinhood Chain:
/// every listed pool, feed, market and the yield vault pass, and wrong addresses are refused.
/// No deployment here (cheap on the public RPC).
///
/// Run with:  $env:FOUNDRY_PROFILE="fork"; forge test --match-contract RobinhoodProvenanceFork -vv
contract RobinhoodProvenanceForkTest is RobinhoodForkBase {
    /// CRWV collateral market priced with the CRCL feed (flagged in docs/ROBINHOOD-CHAIN.md): never usable.
    bytes32 internal constant CRWV_BAD_MARKET = 0x7350ef542bf56a7e71f393b49dbce930b360c2ff042fd8af093d6eaedf0ec219;
    address internal constant CRWV = 0x5f10A1C971B69e47e059e1dC91901B59b3fB49C3;
    address internal constant CRWV_FEED = 0xe1b3aABCAFAd1c94708dc1367dcfF8Aa4407487C;
    /// NVDA: standard proxy, SVR proxy (same aggregator) and the separate 24/7 feed.
    address internal constant NVDA_FEED = 0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15;
    address internal constant NVDA_SVR = 0xCF169363636D73dbBf77733629CB38919d14232d;
    address internal constant NVDA_247 = 0x321A36e441DfBadA01Aa6f9884F14a344E133D1F;

    function setUp() public {
        _fork();
    }

    function test_fork_infra_andYieldVault() public view {
        script.checkInfra();
        script.checkYieldVault(address(script.YIELD_VAULT()));
    }

    function test_fork_yieldVault_refusesOtherAssetsAndNonVaults() public {
        address steak = address(script.YIELD_VAULT());
        vm.mockCall(steak, abi.encodeWithSignature("asset()"), abi.encode(address(0xBEEF)));
        vm.expectRevert(bytes("yield vault must take USDG"));
        script.checkYieldVault(steak);
        vm.clearMockedCalls();
        vm.expectRevert(); // USDG itself has no asset()
        script.checkYieldVault(address(USDG));
        vm.expectRevert(bytes("yield vault has no code"));
        script.checkYieldVault(address(0xBEEF));
    }

    function test_fork_everyPool_fromTheCanonicalFactory() public {
        for (uint256 i; i < cfg.length; ++i) {
            script.checkPool(cfg[i]);
        }
        // AAPL's 500 pool listed under another fee tier: the factory returns a different pool (or none).
        DeployRobinhood.AssetCfg memory a = cfg[_idx("AAPL")];
        a.fee = 3000;
        vm.expectRevert(bytes("AAPL: pool not registered in the Uniswap v3 factory"));
        script.checkPool(a);
        // Another token's pool under AAPL.
        a = cfg[_idx("AAPL")];
        a.pool = cfg[_idx("NVDA")].pool;
        vm.expectRevert(bytes("AAPL: pool not registered in the Uniswap v3 factory"));
        script.checkPool(a);
    }

    /// Delta audit D-C-04: every token is the exact Robinhood beacon proxy on the Robinhood registry, with supply;
    /// another token (even a real Robinhood-listed asset's cash token) is refused.
    function test_fork_everyToken_isARobinhoodStockToken() public {
        for (uint256 i; i < cfg.length; ++i) {
            script.checkToken(cfg[i]);
        }
        DeployRobinhood.AssetCfg memory bad = cfg[_idx("MSFT")];
        bad.token = address(USDG);
        vm.expectRevert(bytes("MSFT: token is not a Robinhood stock token"));
        script.checkToken(bad);
    }

    /// Delta audit D-C-04: a feed must be a Chainlink-operated proxy (code and owner of the USDG / USD feed).
    function test_fork_feed_mustBeChainlinkOperated() public {
        DeployRobinhood.AssetCfg memory bad = cfg[_idx("MSFT")];
        vm.mockCall(bad.feed, abi.encodeWithSignature("owner()"), abi.encode(address(0xBEEF)));
        vm.expectRevert(bytes("MSFT: feed is not a Chainlink-operated proxy"));
        script.checkFeedBinding(bad);
        vm.clearMockedCalls();
        // Not updated for more than 4 days: refused at deploy time.
        _staleFeed(bad.feed, 4 days + 1);
        vm.expectRevert(bytes("MSFT: feed not updated for 4 days"));
        script.checkFeedBinding(bad);
    }

    function test_fork_everyFeed_boundToItsToken() public {
        for (uint256 i; i < cfg.length; ++i) {
            script.checkFeedBinding(cfg[i]);
        }
        DeployRobinhood.AssetCfg memory bad = cfg[_idx("MSFT")];
        bad.feed = cfg[_idx("AMZN")].feed;
        vm.expectRevert(bytes("MSFT: feed description is not RHMSFT / USD"));
        script.checkFeedBinding(bad);
        bad = cfg[_idx("MSFT")];
        bad.token = cfg[_idx("AMZN")].token;
        vm.expectRevert(bytes("MSFT: token symbol mismatch"));
        script.checkFeedBinding(bad);
    }

    function test_fork_sameFeed_acceptsSvrProxy_notThe247Feed() public view {
        assertTrue(script.sameFeed(NVDA_FEED, NVDA_FEED));
        assertTrue(script.sameFeed(NVDA_SVR, NVDA_FEED), "SVR proxy reads the same aggregator");
        assertFalse(script.sameFeed(NVDA_247, NVDA_FEED), "24/7 feed is another aggregator");
        assertFalse(script.sameFeed(cfg[_idx("SPY")].feed, NVDA_FEED));
        assertFalse(script.sameFeed(address(0xBEEF), NVDA_FEED));
    }

    /// The 5 usable markets pass: NVDA and SPY with factory oracles (SVR proxies), SPCX, GOOGL and AAPL with
    /// the pinned custom oracle.
    function test_fork_everyUsableMarket_passes() public view {
        uint256 n;
        for (uint256 i; i < cfg.length; ++i) {
            if (cfg[i].marketId == bytes32(0)) continue;
            script.checkMarket(cfg[i]);
            n++;
        }
        assertEq(n, 5);
    }

    function test_fork_market_refusesWrongOracleFeedCodeOrThinMarket() public {
        // Oracle swapped in the market params.
        DeployRobinhood.AssetCfg memory a = cfg[_idx("AAPL")];
        (address loan, address coll,, address irm, uint256 lltv) = script.MORPHO().idToMarketParams(a.marketId);
        vm.mockCall(
            address(script.MORPHO()),
            abi.encodeWithSignature("idToMarketParams(bytes32)", a.marketId),
            abi.encode(loan, coll, address(0xDEAD), irm, lltv)
        );
        vm.expectRevert(bytes("AAPL: unexpected market oracle"));
        script.checkMarket(a);
        vm.clearMockedCalls();

        // A custom oracle whose code differs from the pinned code.
        a = cfg[_idx("AAPL")];
        a.oracleCodeHash = keccak256("other code");
        vm.expectRevert(bytes("AAPL: custom oracle code changed"));
        script.checkMarket(a);

        // A custom oracle that reads another feed than SaveEZ's.
        a = cfg[_idx("GOOGL")];
        a.feed = cfg[_idx("AAPL")].feed;
        vm.expectRevert(bytes("GOOGL: market oracle reads another feed"));
        script.checkMarket(a);

        // A factory oracle that reads another feed than SaveEZ's.
        a = cfg[_idx("SPY")];
        a.feed = cfg[_idx("QQQ")].feed;
        vm.expectRevert(bytes("SPY: market oracle reads another feed"));
        script.checkMarket(a);

        // A custom-oracle market declared as a factory oracle: not from Morpho's factory.
        a = cfg[_idx("SPCX")];
        a.oracleKind = DeployRobinhood.OracleKind.MorphoChainlinkV2;
        vm.expectRevert(bytes("SPCX: oracle not from Morpho's oracle factory"));
        script.checkMarket(a);

        // Under 10,000 USDG supplied: not usable.
        a = cfg[_idx("NVDA")];
        (, uint128 sShares, uint128 bAssets, uint128 bShares, uint128 last, uint128 fee) = script.MORPHO().market(a.marketId);
        vm.mockCall(
            address(script.MORPHO()),
            abi.encodeWithSignature("market(bytes32)", a.marketId),
            abi.encode(uint128(9_999e6), sShares, bAssets, bShares, last, fee)
        );
        vm.expectRevert(bytes("NVDA: market has under 10,000 USDG supplied"));
        script.checkMarket(a);
        vm.clearMockedCalls();
    }

    /// Behaviour of the custom oracle (SPCX, GOOGL, AAPL markets), documented in the audit note. Read on chain:
    /// selector 0xe4955b3d (the token-feed age limit) = 349,200 s (97 h, a long weekend) and MAX_QUOTE_AGE =
    /// 90,000 s (25 h) for USDG / USD. It prices with a 90 h old token feed, but refuses beyond 97 h, when
    /// USDG / USD is older than 25 h, or while the token's oraclePaused() is on. Refusing stops borrowing
    /// and liquidations in those markets meanwhile.
    function test_fork_customOracle_ageLimits_andOraclePause() public {
        DeployRobinhood.AssetCfg memory a = cfg[_idx("AAPL")];
        IPriceLike o = IPriceLike(a.oracle);
        (bool ok, bytes memory ret) = a.oracle.staticcall(abi.encodeWithSelector(bytes4(0xe4955b3d)));
        assertTrue(ok);
        assertEq(abi.decode(ret, (uint256)), 349_200, "token-feed age limit");

        _staleFeed(a.feed, 90 hours);
        assertGt(o.price(), 0, "a weekend-stale token feed still prices");
        vm.clearMockedCalls();
        _staleFeed(a.feed, 98 hours);
        vm.expectRevert();
        o.price();
        vm.clearMockedCalls();

        _staleFeed(script.USDG_USD_FEED(), 90_001);
        vm.expectRevert();
        o.price();
        vm.clearMockedCalls();
        _freshFeed(script.USDG_USD_FEED());
        assertGt(o.price(), 0);
        vm.clearMockedCalls();

        vm.mockCall(a.token, abi.encodeWithSignature("oraclePaused()"), abi.encode(true));
        vm.expectRevert();
        o.price();
        vm.clearMockedCalls();
    }

    /// The CRWV market priced with the CRCL feed is refused even if it had liquidity.
    function test_fork_mispricedCrwvMarket_refused() public {
        DeployRobinhood.AssetCfg memory a;
        a.symbol = "CRWV";
        a.token = CRWV;
        a.feed = CRWV_FEED;
        a.feedDescription = "Robinhood CRWV / USD";
        a.marketId = CRWV_BAD_MARKET;
        a.lltv = 0.625e18;
        (,, a.oracle,,) = script.MORPHO().idToMarketParams(CRWV_BAD_MARKET);
        a.oracleKind = DeployRobinhood.OracleKind.MorphoChainlinkV2;
        vm.mockCall(
            address(script.MORPHO()),
            abi.encodeWithSignature("market(bytes32)", CRWV_BAD_MARKET),
            abi.encode(uint128(1_000_000e6), uint128(0), uint128(0), uint128(0), uint128(block.timestamp), uint128(0))
        );
        vm.expectRevert(bytes("CRWV: market oracle reads another feed"));
        script.checkMarket(a);
    }
}
