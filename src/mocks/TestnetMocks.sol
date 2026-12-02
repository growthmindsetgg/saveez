// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC4626} from "@openzeppelin/contracts/token/ERC20/extensions/ERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ISwapAdapter, ISellAdapter, IPriceAdapter} from "../interfaces/IAdapters.sol";

// =============================================================================
//  ROBINHOOD CHAIN TESTNET (chain 46630) ONLY. TEST MONEY, NO VALUE.
//  Deployed by script/DeployRobinhoodTestnet.s.sol, never by the mainnet script.
//  These stand in for what the testnet lacks: USDG, Chainlink feeds, Uniswap v3
//  pools and an interest-earning USDG vault. The stock tokens are NOT Robinhood
//  stock tokens, the prices are NOT market prices, the trades are NOT real.
//  The real SaveEZ contracts (Payroll, SipRouter, VaultFactory, EmployeeVault,
//  GiftBox, PriceGuard, adapters) are deployed unchanged on top of them.
// =============================================================================

/// @notice TEST cash token for Robinhood Chain testnet: "SaveEZ Test USDG" (tUSDG), 6 decimals like USDG.
/// One supply is minted once, in the constructor, to the deployer (to seed the test lending markets, the test
/// exchange and the test interest vault). After that the ONLY way to create tUSDG is the public faucet:
/// FAUCET_AMOUNT per address, at most once every FAUCET_COOLDOWN. No owner, no other mint power.
contract TestnetUSDG is ERC20 {
    /// @notice Always true: this token is test money with no value.
    bool public constant IS_TEST_TOKEN = true;
    /// @notice 1,000 tUSDG per claim.
    uint256 public constant FAUCET_AMOUNT = 1_000e6;
    /// @notice One claim per address per day.
    uint256 public constant FAUCET_COOLDOWN = 1 days;

    /// @notice When `account` last received faucet money (0 = never).
    mapping(address account => uint256) public lastFaucetAt;

    error ZeroAddress();
    error FaucetCooldown(uint256 nextAt);

    event FaucetClaimed(address indexed caller, address indexed to, uint256 amount);

    constructor(address initialHolder, uint256 initialSupply) ERC20("SaveEZ Test USDG", "tUSDG") {
        if (initialHolder == address(0)) revert ZeroAddress();
        _mint(initialHolder, initialSupply);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Sends FAUCET_AMOUNT test USDG to the caller. Once per day per address.
    function faucet() external returns (uint256) {
        return _drip(msg.sender);
    }

    /// @notice Sends FAUCET_AMOUNT test USDG to `to` (lets someone else pay the gas). Same daily limit for `to`.
    function faucetTo(address to) external returns (uint256) {
        return _drip(to);
    }

    /// @notice Earliest time `account` can claim again (0 = now).
    function nextFaucetAt(address account) public view returns (uint256) {
        uint256 last = lastFaucetAt[account];
        return last == 0 ? 0 : last + FAUCET_COOLDOWN;
    }

    function _drip(address to) internal returns (uint256) {
        if (to == address(0)) revert ZeroAddress();
        uint256 next = nextFaucetAt(to);
        if (block.timestamp < next) revert FaucetCooldown(next);
        lastFaucetAt[to] = block.timestamp;
        _mint(to, FAUCET_AMOUNT);
        emit FaucetClaimed(msg.sender, to, FAUCET_AMOUNT);
        return FAUCET_AMOUNT;
    }
}

/// @notice TEST stock token for Robinhood Chain testnet ("SaveEZ Test Apple", tAAPL), 18 decimals like the real
/// Robinhood stock tokens. Not a security and not backed by anything. The owner (the testnet deployer) mints the
/// test exchange's inventory and can raise `oraclePaused()`, the same corporate-action flag the real tokens have,
/// so PriceGuard's fail-closed rule can be shown on testnet.
contract TestnetStockToken is ERC20, Ownable {
    /// @notice Always true: this token is test money with no value.
    bool public constant IS_TEST_TOKEN = true;
    bool internal _oraclePaused;

    event OraclePausedSet(bool paused);

    constructor(string memory name_, string memory symbol_, address owner_) ERC20(name_, symbol_) Ownable(owner_) {}

    /// @notice Same selector as on Robinhood stock tokens (0x7706ba52). PriceGuard refuses prices while true.
    function oraclePaused() external view returns (bool) {
        return _oraclePaused;
    }

    function setOraclePaused(bool paused) external onlyOwner {
        _oraclePaused = paused;
        emit OraclePausedSet(paused);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}

/// @notice TEST Chainlink-style price feed for Robinhood Chain testnet (8 decimals, same read functions as a
/// Chainlink proxy). The price is whatever an updater last set: the deployer seeds it from the real mainnet feed
/// on deploy day, then the owner and the updaters (the keeper wallet) can move it for demos.
///
/// Freshness: with `alwaysFresh` on (the default) the feed reports the current block time as its update time, so
/// PriceGuard's 26 hour age limit always passes and no bot is needed. Switch it off to simulate a closed market:
/// then the feed reports the time of the last setPrice/poke and goes stale after 26 hours unless the price bot
/// (script/TestnetPrices.s.sol) pokes it.
contract TestnetPriceFeed is Ownable {
    uint8 public constant decimals = 8;
    uint256 public constant version = 4;
    /// @notice Always true: this feed is a test price, not a market price.
    bool public constant IS_TEST_FEED = true;

    string public description;
    /// @notice True: report block.timestamp as the update time. False: report the last real update.
    bool public alwaysFresh = true;
    mapping(address account => bool) public isUpdater;

    int256 internal _answer;
    uint256 internal _updatedAt;
    uint80 internal _roundId;

    error NotUpdater();
    error BadPrice();
    error NoRound();

    event UpdaterSet(address indexed account, bool allowed);
    event AnswerUpdated(int256 indexed current, uint256 indexed roundId, uint256 updatedAt);
    event AlwaysFreshSet(bool on);

    modifier onlyUpdater() {
        if (!isUpdater[msg.sender] && msg.sender != owner()) revert NotUpdater();
        _;
    }

    constructor(string memory description_, int256 initialPrice, address owner_) Ownable(owner_) {
        description = description_;
        _set(initialPrice);
    }

    function setUpdater(address account, bool allowed) external onlyOwner {
        isUpdater[account] = allowed;
        emit UpdaterSet(account, allowed);
    }

    /// @notice New price (8 decimals, 1 USD = 1e8).
    function setPrice(int256 price) external onlyUpdater {
        _set(price);
    }

    /// @notice Same price, new update time (what a heartbeat does).
    function poke() external onlyUpdater {
        _set(_answer);
    }

    function setAlwaysFresh(bool on) external onlyUpdater {
        alwaysFresh = on;
        emit AlwaysFreshSet(on);
    }

    function latestRoundData() public view returns (uint80, int256, uint256, uint256, uint80) {
        uint256 at = alwaysFresh ? block.timestamp : _updatedAt;
        return (_roundId, _answer, at, at, _roundId);
    }

    /// @notice Only the latest round is kept.
    function getRoundData(uint80 roundId_) external view returns (uint80, int256, uint256, uint256, uint80) {
        if (roundId_ != _roundId) revert NoRound();
        return latestRoundData();
    }

    function latestAnswer() external view returns (int256) {
        return _answer;
    }

    function latestTimestamp() external view returns (uint256) {
        return alwaysFresh ? block.timestamp : _updatedAt;
    }

    function latestRound() external view returns (uint256) {
        return _roundId;
    }

    /// @notice Time of the last setPrice or poke, whatever `alwaysFresh` says.
    function lastUpdatedAt() external view returns (uint256) {
        return _updatedAt;
    }

    function _set(int256 price) internal {
        if (price <= 0) revert BadPrice();
        _answer = price;
        _updatedAt = block.timestamp;
        uint80 id = ++_roundId;
        emit AnswerUpdated(price, id, block.timestamp);
    }
}

/// @notice TEST exchange for Robinhood Chain testnet, standing in for the Uniswap v3 TOKEN/USDG pools. Trades in
/// BOTH directions at the test feed price minus a fixed per-asset fee, out of its own inventory:
///   - buy  (ISwapAdapter.swapExactUsdcForStock): tUSDG in, test stock out of the stock inventory;
///   - sell (ISellAdapter.swapExactStockForUsdc): test stock in, tUSDG out of the tUSDG inventory.
/// The fee is in Uniswap units (1e-6, 500 = 0.05%) and equals the fee tier of the real asset's mainnet pool, so
/// PriceGuard is configured with the same "pool fee" and its floor works exactly as on mainnet: a buy here fills
/// exactly at the guard's floor for zero slippage. `poolOf` and `feeOf` answer like UniswapV3SwapAdapter's.
///
/// The owner (the testnet deployer) can move the venue's own inventory (to rebalance it); it never has any power
/// over a SaveEZ vault. Inventory is seeded by the deployer and refilled by trades in the other direction.
contract TestnetSwapVenue is ISwapAdapter, ISellAdapter, Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Highest fee an asset can have: 1% (the largest Uniswap v3 tier).
    uint24 public constant MAX_FEE = 10_000;
    /// @notice Always true: trades here are test trades at test prices.
    bool public constant IS_TEST_VENUE = true;

    /// The cash token (tUSDG). Named `usdc` like the other adapters.
    IERC20 public immutable usdc;
    IPriceAdapter public immutable priceAdapter;
    uint256 internal immutable usdcUnit;

    /// @notice Fee per asset in 1e-6 units, fixed at deployment.
    mapping(address stock => uint24) public feeOf;
    mapping(address stock => bool) public isListed;
    address[] internal _stocks;

    error LengthMismatch();
    error BadFee(address stock);
    error Duplicate(address stock);
    error NotListed(address stock);
    error ZeroAmount();
    error ZeroAddress();
    error SlippageExceeded(uint256 out, uint256 minOut);
    error InventoryTooLow(address token, uint256 needed, uint256 available);

    event Bought(address indexed buyer, address indexed stock, uint256 usdcIn, uint256 stockOut, address to);
    event Sold(address indexed seller, address indexed stock, uint256 stockIn, uint256 usdcOut, address to);
    event InventoryWithdrawn(address indexed token, address indexed to, uint256 amount);

    constructor(
        IERC20 usdc_,
        IPriceAdapter priceAdapter_,
        address[] memory stocks_,
        uint24[] memory fees_,
        address owner_
    ) Ownable(owner_) {
        if (stocks_.length != fees_.length) revert LengthMismatch();
        if (address(usdc_) == address(0) || address(priceAdapter_) == address(0)) revert ZeroAddress();
        usdc = usdc_;
        priceAdapter = priceAdapter_;
        usdcUnit = 10 ** IERC20Metadata(address(usdc_)).decimals();
        for (uint256 i; i < stocks_.length; ++i) {
            address s = stocks_[i];
            if (s == address(0)) revert ZeroAddress();
            if (isListed[s]) revert Duplicate(s);
            if (fees_[i] > MAX_FEE) revert BadFee(s);
            isListed[s] = true;
            feeOf[s] = fees_[i];
            _stocks.push(s);
        }
    }

    /// @notice The "pool" of a listed asset: this venue (like UniswapV3SwapAdapter.poolOf). Zero when not listed.
    function poolOf(address stock) external view returns (address) {
        return isListed[stock] ? address(this) : address(0);
    }

    function stocks() external view returns (address[] memory) {
        return _stocks;
    }

    /// @notice Stock that `usdcIn` buys right now: the feed quote minus the asset's fee.
    function quoteBuy(address stock, uint256 usdcIn) public view returns (uint256 stockOut) {
        if (!isListed[stock]) revert NotListed(stock);
        (uint256 price, uint8 dec,) = priceAdapter.getPrice(stock);
        uint256 stockUnit = 10 ** IERC20Metadata(stock).decimals();
        // Same rounding as PriceGuard: quote first, then the fee, both rounded down.
        uint256 atPrice = Math.mulDiv(usdcIn, stockUnit * 10 ** dec, price * usdcUnit);
        stockOut = Math.mulDiv(atPrice, 1e6 - feeOf[stock], 1e6);
    }

    /// @notice tUSDG that `stockIn` sells for right now: the feed value minus the asset's fee.
    function quoteSell(address stock, uint256 stockIn) public view returns (uint256 usdcOut) {
        if (!isListed[stock]) revert NotListed(stock);
        (uint256 price, uint8 dec,) = priceAdapter.getPrice(stock);
        uint256 stockUnit = 10 ** IERC20Metadata(stock).decimals();
        uint256 atPrice = Math.mulDiv(stockIn, price * usdcUnit, stockUnit * 10 ** dec);
        usdcOut = Math.mulDiv(atPrice, 1e6 - feeOf[stock], 1e6);
    }

    /// @inheritdoc ISwapAdapter
    function swapExactUsdcForStock(address stock, uint256 usdcIn, uint256 minStockOut, address to)
        external
        nonReentrant
        returns (uint256 stockOut)
    {
        if (usdcIn == 0) revert ZeroAmount();
        if (to == address(0)) revert ZeroAddress();
        stockOut = quoteBuy(stock, usdcIn);
        if (stockOut == 0) revert ZeroAmount();
        if (stockOut < minStockOut) revert SlippageExceeded(stockOut, minStockOut);
        uint256 available = IERC20(stock).balanceOf(address(this));
        if (stockOut > available) revert InventoryTooLow(stock, stockOut, available);
        usdc.safeTransferFrom(msg.sender, address(this), usdcIn);
        IERC20(stock).safeTransfer(to, stockOut);
        emit Bought(msg.sender, stock, usdcIn, stockOut, to);
    }

    /// @inheritdoc ISellAdapter
    function swapExactStockForUsdc(address stock, uint256 stockIn, uint256 minUsdcOut, address to)
        external
        nonReentrant
        returns (uint256 usdcOut)
    {
        if (stockIn == 0) revert ZeroAmount();
        if (to == address(0)) revert ZeroAddress();
        usdcOut = quoteSell(stock, stockIn);
        if (usdcOut == 0) revert ZeroAmount();
        if (usdcOut < minUsdcOut) revert SlippageExceeded(usdcOut, minUsdcOut);
        uint256 available = usdc.balanceOf(address(this));
        if (usdcOut > available) revert InventoryTooLow(address(usdc), usdcOut, available);
        IERC20(stock).safeTransferFrom(msg.sender, address(this), stockIn);
        usdc.safeTransfer(to, usdcOut);
        emit Sold(msg.sender, stock, stockIn, usdcOut, to);
    }

    /// @notice The testnet operator moves the venue's own test inventory (rebalancing). Never a user's funds.
    function withdrawInventory(IERC20 token, address to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        token.safeTransfer(to, amount);
        emit InventoryWithdrawn(address(token), to, amount);
    }
}

/// @notice TEST interest-earning tUSDG vault (ERC-4626) for Robinhood Chain testnet, standing in for Steakhouse
/// USDG. Deposits grow at a fixed simple yearly rate (`aprBps`), paid out of tUSDG the deployer parks here as an
/// interest reserve. Value never exceeds what the vault holds, so it is always solvent; when the reserve is used up
/// growth simply stops. No owner, no fee, no admin.
contract TestnetYieldVault is ERC4626 {
    uint256 public constant MAX_APR_BPS = 2_000;
    /// @notice Always true: interest here is test money with no value.
    bool public constant IS_TEST_VAULT = true;

    /// @notice Simple yearly rate depositors earn, in basis points (400 = 4% a year).
    uint256 public immutable aprBps;
    /// @notice Depositors' assets at `lastAccrual` (interest is added on top since then).
    uint256 public accountedAssets;
    uint256 public lastAccrual;

    error BadApr();

    constructor(IERC20 asset_, uint256 aprBps_)
        ERC20("SaveEZ Test Yield USDG", "tyUSDG")
        ERC4626(asset_)
    {
        if (aprBps_ > MAX_APR_BPS) revert BadApr();
        aprBps = aprBps_;
        lastAccrual = block.timestamp;
    }

    /// @notice Depositors' assets with interest up to now, capped at the vault's balance.
    function totalAssets() public view override returns (uint256) {
        uint256 grown = accountedAssets + _pendingInterest();
        uint256 bal = IERC20(asset()).balanceOf(address(this));
        return grown < bal ? grown : bal;
    }

    /// @notice tUSDG held here beyond what depositors own: what future interest is paid from.
    function interestReserve() external view returns (uint256) {
        uint256 bal = IERC20(asset()).balanceOf(address(this));
        uint256 owed = totalAssets();
        return bal > owed ? bal - owed : 0;
    }

    function _pendingInterest() internal view returns (uint256) {
        if (accountedAssets == 0) return 0;
        return Math.mulDiv(accountedAssets, aprBps * (block.timestamp - lastAccrual), 10_000 * 365 days);
    }

    function _settle() internal {
        accountedAssets = totalAssets();
        lastAccrual = block.timestamp;
    }

    function _deposit(address caller, address receiver, uint256 assets, uint256 shares) internal override {
        _settle();
        super._deposit(caller, receiver, assets, shares);
        accountedAssets += assets;
    }

    function _withdraw(address caller, address receiver, address owner_, uint256 assets, uint256 shares)
        internal
        override
    {
        _settle();
        super._withdraw(caller, receiver, owner_, assets, shares);
        accountedAssets = assets < accountedAssets ? accountedAssets - assets : 0;
    }
}
