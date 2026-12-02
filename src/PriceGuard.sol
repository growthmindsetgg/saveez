// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPriceAdapter} from "./interfaces/IAdapters.sol";

interface ISequencerUptimeFeed {
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/// @title PriceGuard
/// @notice The price floor for buys SaveEZ makes on a person's behalf without them signing that exact buy
/// (recurring SipRouter plans and the Payroll emergency rule). Fixed forever at deployment, no owner.
///
/// For each asset it holds the oldest oracle price a buy may rely on (audit L-06). Robinhood stock and ETF
/// feeds have a 24 h heartbeat and hold their last price over weekends and market holidays, so the
/// Robinhood Chain deployment uses 26 hours: weekend recurring buys wait for Monday's first update.
/// Optionally it also reads a Chainlink L2 sequencer uptime feed: while the sequencer is down, or for one
/// hour after it restarts, prices may look fresh but be wrong, so every guarded buy is refused.
/// Chainlink publishes NO sequencer uptime feed for Robinhood Chain (November 2026), so the Robinhood
/// deployment passes address(0) and that check is skipped (documented gap, docs/audit/CONTRACTS.md).
///
/// The cash token (USDG on Robinhood Chain; the parameter keeps its old name `usdc`) is valued at exactly
/// 1 USD (audit I-07): a premium loosens the floor slightly, a discount only makes buys revert, which is safe.
///
/// Corporate actions (delta audit D-C-01): Robinhood stock tokens expose `oraclePaused()`, raised around splits
/// and multiplier updates when the feed value may be wrong. The constructor probes each asset once: an asset
/// that answers the call at deployment is recorded in `hasOraclePauseFlag`, and from then on every guarded
/// price of it is refused while the flag is on, and also when the call later reverts or answers malformed
/// (fail closed). An asset that did not answer at deployment (no such function, for example a local mock) is
/// never treated as paused: only for those is a missing function read as "not paused".
///
/// Pool fee (delta audit D-C-07): the floor is measured after the asset's Uniswap v3 pool fee, fixed per asset
/// at deployment (the deploy script checks it equals the swap adapter's fee tier). Without it the 1% fee-tier
/// pools (MSTR, GME, DELL) could only fill while trading below the oracle; the 0.05% pools lose 5 bps of floor.
contract PriceGuard {
    /// How long after the sequencer comes back before guarded buys may run again.
    uint256 public constant SEQUENCER_GRACE_PERIOD = 1 hours;
    /// Highest pool fee a floor may allow for, in Uniswap units of 1e-6 (10_000 = 1%, the largest standard tier).
    uint24 public constant MAX_POOL_FEE = 10_000;
    /// `oraclePaused()` on Robinhood stock tokens.
    bytes4 internal constant ORACLE_PAUSED_SELECTOR = 0x7706ba52;

    IPriceAdapter public immutable priceAdapter;
    /// Chainlink L2 sequencer uptime feed (answer 0 = up, 1 = down), or zero to skip the check.
    address public immutable sequencerUptimeFeed;
    uint256 internal immutable usdcUnit;

    /// @notice Oldest price (seconds) a guarded buy of `asset` may use. Set once in the constructor, never
    /// changed. Zero means the asset is not configured and every guarded buy of it is refused.
    mapping(address asset => uint32) public maxPriceAgeOf;
    /// @notice Fee of the asset's swap pool (1e-6 units, 500 = 0.05%) that the floor allows for. Fixed forever.
    mapping(address asset => uint24) public poolFeeOf;
    /// @notice True when the asset answered `oraclePaused()` at deployment. For such an asset a raised flag, a
    /// revert or a malformed answer refuses every guarded price (fail closed).
    mapping(address asset => bool) public hasOraclePauseFlag;

    error LengthMismatch();
    error BadMaxPriceAge(address asset);
    error NoMaxPriceAge(address asset);
    error StalePrice(address asset, uint256 updatedAt);
    error SequencerDown();
    error SequencerGracePeriod(uint256 restartedAt);
    error OraclePaused(address asset);
    error BadPoolFee(address asset, uint24 fee);

    /// @param assets_ every asset SaveEZ lists
    /// @param maxPriceAges_ the oldest price age per asset, in seconds, each above zero (testnets with
    /// hand-set mock prices pass type(uint32).max to switch staleness off)
    /// @param poolFees_ the fee of each asset's swap pool in 1e-6 units (100, 500, 3000 or 10000; 0 for an
    /// exchange without a fee), at most MAX_POOL_FEE
    /// @param sequencerUptimeFeed_ Chainlink L2 sequencer uptime feed, or address(0) (testnet/local)
    constructor(
        IPriceAdapter priceAdapter_,
        IERC20Metadata usdc_,
        address[] memory assets_,
        uint32[] memory maxPriceAges_,
        uint24[] memory poolFees_,
        address sequencerUptimeFeed_
    ) {
        if (assets_.length != maxPriceAges_.length || assets_.length != poolFees_.length) revert LengthMismatch();
        for (uint256 i; i < assets_.length; ++i) {
            address asset = assets_[i];
            if (maxPriceAges_[i] == 0) revert BadMaxPriceAge(asset);
            if (poolFees_[i] > MAX_POOL_FEE) revert BadPoolFee(asset, poolFees_[i]);
            maxPriceAgeOf[asset] = maxPriceAges_[i];
            poolFeeOf[asset] = poolFees_[i];
            (bool ok, bytes memory ret) = asset.staticcall(abi.encodeWithSelector(ORACLE_PAUSED_SELECTOR));
            if (ok && ret.length >= 32) hasOraclePauseFlag[asset] = true;
        }
        priceAdapter = priceAdapter_;
        usdcUnit = 10 ** usdc_.decimals();
        sequencerUptimeFeed = sequencerUptimeFeed_;
    }

    /// @notice Oracle price of `asset`, refused when it is older than the asset's limit, when the token says its
    /// oracle is paused (corporate action), or when the sequencer is down or restarted less than an hour ago.
    function checkedPrice(address asset) public view returns (uint256 price, uint8 decimals) {
        checkSequencer();
        uint32 maxAge = maxPriceAgeOf[asset];
        if (maxAge == 0) revert NoMaxPriceAge(asset);
        if (isOraclePaused(asset)) revert OraclePaused(asset);
        uint256 updatedAt;
        (price, decimals, updatedAt) = priceAdapter.getPrice(asset);
        if (updatedAt < block.timestamp && block.timestamp - updatedAt > maxAge) revert StalePrice(asset, updatedAt);
    }

    /// @notice Least `asset` a guarded buy of `usdcAmount` (after any SaveEZ fee) must receive: the oracle quote,
    /// minus the asset's pool fee, minus `slippageBps`. Reverts with the reason when the price cannot be trusted
    /// right now (stale, oracle paused, sequencer).
    function minOut(address asset, uint256 usdcAmount, uint16 slippageBps) external view returns (uint256) {
        (uint256 price, uint8 decimals) = checkedPrice(asset);
        uint256 keep = uint256(1e6 - poolFeeOf[asset]) * (10_000 - slippageBps); // 1e10 = 100%
        return Math.mulDiv(_quote(asset, usdcAmount, price, decimals), keep, 1e10);
    }

    /// @notice Sell direction: least USDC a guarded sale of `assetAmount` of `asset` must receive: the oracle value,
    /// minus the asset's pool fee, minus `slippageBps`. Same refusals as minOut (stale, oracle paused, sequencer).
    /// Used by SellRouter for market sells and limit-order fills.
    function minUsdcOut(address asset, uint256 assetAmount, uint16 slippageBps) external view returns (uint256) {
        (uint256 price, uint8 decimals) = checkedPrice(asset);
        uint256 keep = uint256(1e6 - poolFeeOf[asset]) * (10_000 - slippageBps); // 1e10 = 100%
        return Math.mulDiv(_value(asset, assetAmount, price, decimals), keep, 1e10);
    }

    /// @notice USDC that `assetAmount` of `asset` is worth at exactly the oracle price. Unchecked (no age, pause or
    /// sequencer check, no pool fee): for display only.
    function quoteUsdc(address asset, uint256 assetAmount) external view returns (uint256) {
        (uint256 price, uint8 decimals,) = priceAdapter.getPrice(asset);
        return _value(asset, assetAmount, price, decimals);
    }

    /// @notice True while `asset` reports `oraclePaused()` (corporate action), or, for an asset that had the flag
    /// at deployment, when the call now reverts or answers malformed. Always false for an asset without the flag.
    function isOraclePaused(address asset) public view returns (bool) {
        if (!hasOraclePauseFlag[asset]) return false;
        (bool ok, bytes memory ret) = asset.staticcall(abi.encodeWithSelector(ORACLE_PAUSED_SELECTOR));
        if (!ok || ret.length < 32) return true;
        return abi.decode(ret, (uint256)) != 0;
    }

    /// @notice `asset` that `usdcAmount` buys at exactly the oracle price. Unchecked (no age, pause or sequencer
    /// check, no pool fee): for display and for one-time buys, where the person sets their own minimum.
    function quote(address asset, uint256 usdcAmount) external view returns (uint256) {
        (uint256 price, uint8 decimals,) = priceAdapter.getPrice(asset);
        return _quote(asset, usdcAmount, price, decimals);
    }

    /// @notice Reverts while the sequencer is down or within the grace period after a restart.
    function checkSequencer() public view {
        if (sequencerUptimeFeed == address(0)) return;
        (, int256 answer, uint256 startedAt,,) = ISequencerUptimeFeed(sequencerUptimeFeed).latestRoundData();
        // answer 0 = up, anything else = down. startedAt 0 = no valid round yet: treat as down.
        if (answer != 0 || startedAt == 0) revert SequencerDown();
        if (block.timestamp - startedAt <= SEQUENCER_GRACE_PERIOD) revert SequencerGracePeriod(startedAt);
    }

    /// @notice One call for the app: can a guarded buy of `asset` run right now, and why not.
    /// @return ok true when the price, oracle-pause and sequencer checks pass (false while the token's oracle is
    /// paused for a corporate action)
    /// @return updatedAt time of the asset's last oracle update (0 if the feed cannot be read)
    /// @return maxAge the asset's price age limit in seconds
    /// @return sequencerOk false while the sequencer is down or in its grace period
    function priceStatus(address asset)
        external
        view
        returns (bool ok, uint256 updatedAt, uint32 maxAge, bool sequencerOk)
    {
        maxAge = maxPriceAgeOf[asset];
        try this.checkSequencer() {
            sequencerOk = true;
        } catch {}
        try priceAdapter.getPrice(asset) returns (uint256, uint8, uint256 at) {
            updatedAt = at;
        } catch {}
        ok = sequencerOk && maxAge != 0 && updatedAt != 0 && !isOraclePaused(asset)
            && (updatedAt > block.timestamp || block.timestamp - updatedAt <= maxAge);
    }

    function _quote(address asset, uint256 usdcAmount, uint256 price, uint8 decimals) internal view returns (uint256) {
        uint256 assetUnit = 10 ** IERC20Metadata(asset).decimals();
        return Math.mulDiv(usdcAmount, assetUnit * 10 ** decimals, price * usdcUnit);
    }

    /// @dev USDC value of `assetAmount` at `price` (rounded down).
    function _value(address asset, uint256 assetAmount, uint256 price, uint8 decimals) internal view returns (uint256) {
        uint256 assetUnit = 10 ** IERC20Metadata(asset).decimals();
        return Math.mulDiv(assetAmount, price * usdcUnit, assetUnit * 10 ** decimals);
    }
}
