// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ISellAdapter} from "./interfaces/IAdapters.sol";
import {VaultFactory} from "./VaultFactory.sol";
import {EmployeeVault} from "./EmployeeVault.sol";
import {PriceGuard} from "./PriceGuard.sol";

/// @title SellRouter
/// @notice Selling for SaveEZ: a person sells their stock and ETF tokens for USDC (USDG on Robinhood Chain; names
/// keep "usdc") either now, at market, or with a limit order filled later. No owner, no settings, no fee, no
/// upgrade. It never holds anyone's tokens or USDC between transactions.
///
/// Where the tokens are (`source`): the person's SaveEZ vault (the main case; the person first approves this router
/// once in their vault with EmployeeVault.setSellRouter, and can switch it off at any time) or their own wallet
/// (the router pulls exactly the order amount, at fill time, with the allowance the person gave it). Where the USDC
/// goes (`proceedsTo`): the person's vault or the person's wallet, chosen by the person. There is no address
/// parameter: nobody can send proceeds anywhere else.
///
/// Market sell (`sell`): only for the caller's own holdings. Minimum = the larger of the caller's own minimum and
/// PriceGuard.minUsdcOut (fresh, not oracle-paused Chainlink value, minus the pool fee, minus the caller's
/// slippage of at most 10%).
///
/// Limit order (`placeOrder`): "sell `amount` of `stock` if I get at least `limitPrice` USDC per token", optionally
/// until `expiresAt`. Only the person creates and cancels their orders. It can be filled by the person, by the
/// SaveEZ keeper fixed at deployment (unless the person switched it off) or by an executor the person approved.
/// A fill always swaps the whole amount (all or nothing, no partial fills) and must give at least
///   max( ceil(amount * limitPrice / 1 token),  oracle value * (1 - pool fee) * (1 - slippage) )
/// as the swap's own minimum, in the same transaction, and PriceGuard must accept the price (not older than the
/// asset's limit, not oracle-paused). `slippage` is the order's `maxSlippageBps` (at most 10%) and, when the keeper
/// fills, at most `keeperMaxSlippageBps` (fixed at deployment). So a limit far below the oracle price works as
/// "sell at market, but no worse than the oracle minus the pool fee minus the slippage", never below the limit,
/// and a leaked keeper key cannot fill below the oracle minus the pool fee minus its cap whatever the limit says.
///
/// An order is an authorization, not a reservation: the tokens stay where they are and fully usable (withdraw,
/// lock as collateral, other orders). When the free balance (vault stock locked as Morpho collateral never counts)
/// or the wallet allowance is too small at fill time, the fill reverts and the order stays open; canFill says why.
/// Stale weekend feeds and corporate-action pauses stop every sale (market and limit) until the price is good
/// again; withdraw and cancel always work.
contract SellRouter is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// Most a sale may fill below the oracle value after the pool fee (10%), for the person and their executors.
    uint16 public constant MAX_SLIPPAGE_BPS = 1000;
    /// Most open orders one person may have at a time (keeps the keeper's scan and the app's lists small).
    uint256 public constant MAX_OPEN_ORDERS = 50;
    /// Latest expiry an order can be given, from its creation. 0 means no expiry (good until cancelled).
    uint256 public constant MAX_EXPIRY = 365 days;
    /// Largest page the list views return.
    uint256 public constant MAX_PAGE = 100;

    /// Where the tokens of a sale come from, or where its USDC goes.
    enum Account {
        Vault,
        Wallet
    }

    enum Status {
        None,
        Open,
        Filled,
        Cancelled,
        Expired
    }

    /// Why an order cannot be filled right now (canFill / canFillBy). `Ok` = a fill can be tried: it still reverts
    /// if the pool pays less than `minUsdcOut`.
    enum FillCheck {
        Ok,
        NoOrder, // no order with this id
        NotOpen, // filled, cancelled or expired
        Expired, // past its expiry (anyone may call expireOrder)
        NotAllowed, // this caller may not fill it (not the owner, an approved executor, or the allowed keeper)
        PriceUnavailable, // PriceGuard refuses the price: older than the limit, oracle paused, or sequencer
        LimitNotReached, // at the oracle price after the pool fee the limit is not met (the pool may still pay it)
        NoVault, // a vault order but the owner has no vault
        RouterNotApproved, // a vault order but the owner switched this router off in their vault
        InsufficientBalance, // free vault balance (collateral excluded) or wallet balance below the amount
        InsufficientAllowance // a wallet order and the owner's allowance to this router is below the amount
    }

    /// @dev Three storage slots.
    struct Order {
        address owner;
        uint40 expiresAt; // 0 = no expiry
        uint16 maxSlippageBps; // how far below the oracle value (after the pool fee) a fill may go
        Account source;
        Account proceedsTo;
        Status status;
        address stock;
        uint40 createdAt;
        uint128 amount; // token units (18 decimals for Robinhood tokens)
        uint128 limitPrice; // USDC base units (6 decimals) per whole token
    }

    IERC20 public immutable usdc;
    VaultFactory public immutable factory;
    /// The exchange every sale goes through (UniswapV3SwapAdapter on Robinhood Chain).
    ISellAdapter public immutable sellAdapter;
    /// Oracle checks and the floor for every sale (price age, oraclePaused, pool fee).
    PriceGuard public immutable priceGuard;
    /// @notice The SaveEZ keeper bot: may fill any open order unless that person switched it off. Zero = none.
    address public immutable keeper;
    /// @notice Most a keeper fill may go below the oracle value after the pool fee, whatever the order allows.
    uint16 public immutable keeperMaxSlippageBps;

    /// @notice Number of orders ever placed. Order ids run from 1 to orderCount.
    uint256 public orderCount;
    mapping(uint256 id => Order) internal _orders;
    mapping(address user => uint256[]) internal _openOf;
    uint256[] internal _open;
    /// @dev Position + 1 of an open order in its owner's list and in the global list (0 = not listed).
    mapping(uint256 id => uint256) internal _userPos;
    mapping(uint256 id => uint256) internal _globalPos;

    /// @notice Extra executors a person approved to fill their orders (for example their own bot).
    mapping(address user => mapping(address executor => bool)) public isExecutor;
    /// @notice True when the person switched the keeper off. Default false: the keeper may fill.
    mapping(address user => bool) public keeperBlocked;

    error ZeroAmount();
    error ZeroAddress();
    error UnsupportedStock(address stock);
    error BadSlippage();
    error BadExpiry();
    error NoVault();
    error RouterNotApproved();
    error TooManyOpenOrders();
    error NotOrderOwner();
    error NotOpen(Status status);
    error OrderHasExpired(uint40 expiresAt);
    error NotExpired();
    error NotExecutor();
    error BadTransfer();
    error BelowMinimum(uint256 usdcOut, uint256 minUsdcOut);
    error PageTooLarge();

    /// A market sale ran. `minUsdcOut` is the minimum the swap had to meet.
    event Sold(
        address indexed owner,
        address indexed stock,
        uint256 amount,
        uint256 usdcOut,
        uint256 minUsdcOut,
        Account source,
        Account proceedsTo
    );
    event OrderPlaced(
        uint256 indexed id,
        address indexed owner,
        address indexed stock,
        uint256 amount,
        uint256 limitPrice,
        uint16 maxSlippageBps,
        uint40 expiresAt,
        Account source,
        Account proceedsTo
    );
    event OrderCancelled(uint256 indexed id, address indexed owner);
    event OrderExpired(uint256 indexed id, address indexed owner);
    event OrderFilled(
        uint256 indexed id,
        address indexed owner,
        address indexed executor,
        address stock,
        uint256 amount,
        uint256 usdcOut,
        uint256 minUsdcOut
    );
    event ExecutorSet(address indexed user, address indexed executor, bool allowed);
    event KeeperAllowedSet(address indexed user, bool allowed);

    constructor(
        IERC20 usdc_,
        VaultFactory factory_,
        ISellAdapter sellAdapter_,
        PriceGuard priceGuard_,
        address keeper_,
        uint16 keeperMaxSlippageBps_
    ) {
        if (
            address(usdc_) == address(0) || address(factory_) == address(0) || address(sellAdapter_) == address(0)
                || address(priceGuard_) == address(0)
        ) revert ZeroAddress();
        if (keeperMaxSlippageBps_ == 0 || keeperMaxSlippageBps_ > MAX_SLIPPAGE_BPS) revert BadSlippage();
        usdc = usdc_;
        factory = factory_;
        sellAdapter = sellAdapter_;
        priceGuard = priceGuard_;
        keeper = keeper_;
        keeperMaxSlippageBps = keeperMaxSlippageBps_;
    }

    // ------------------------------------------------------------------ market sell

    /// @notice Sell `amount` of your own `stock` now. Free (no SaveEZ fee). Reverts unless the swap pays at least
    /// the larger of `minUsdcOut` and the oracle value minus the pool fee minus `maxSlippageBps` (at most 10%), and
    /// while PriceGuard refuses the price (stale, for example on weekends, or oracle paused).
    /// @param source Vault: free stock in your SaveEZ vault (approve this router there first). Wallet: from your
    /// wallet (approve this router for `amount` on the token first).
    /// @param proceedsTo Vault: the USDC lands in your vault. Wallet: in your wallet.
    function sell(
        address stock,
        uint256 amount,
        uint16 maxSlippageBps,
        uint256 minUsdcOut,
        Account source,
        Account proceedsTo
    ) external nonReentrant returns (uint256 usdcOut) {
        _requireSupported(stock);
        if (amount == 0) revert ZeroAmount();
        if (maxSlippageBps > MAX_SLIPPAGE_BPS) revert BadSlippage();
        uint256 floor = priceGuard.minUsdcOut(stock, amount, maxSlippageBps);
        if (minUsdcOut > floor) floor = minUsdcOut;
        if (floor == 0) revert ZeroAmount();
        usdcOut = _execute(msg.sender, stock, amount, floor, source, proceedsTo);
        emit Sold(msg.sender, stock, amount, usdcOut, floor, source, proceedsTo);
    }

    // ------------------------------------------------------------------ limit orders

    /// @notice Place a limit sell order for your own holdings: sell all of `amount` of `stock` when it gets at least
    /// `limitPrice` USDC (6-decimal base units) per whole token, in total rounded up.
    /// @param maxSlippageBps how far below the oracle value (after the pool fee) a fill may still go, at most 10%.
    /// A keeper fill is also capped at keeperMaxSlippageBps. A fill never goes below the limit.
    /// @param expiresAt last moment it may be filled, or 0 for no expiry (at most 365 days ahead).
    /// @param source Vault (approve this router in your vault first) or Wallet (approve this router on the token).
    /// @param proceedsTo Vault or Wallet: where the USDC goes, always yours.
    function placeOrder(
        address stock,
        uint128 amount,
        uint128 limitPrice,
        uint16 maxSlippageBps,
        uint40 expiresAt,
        Account source,
        Account proceedsTo
    ) external nonReentrant returns (uint256 id) {
        _requireSupported(stock);
        if (amount == 0 || limitPrice == 0) revert ZeroAmount();
        if (maxSlippageBps > MAX_SLIPPAGE_BPS) revert BadSlippage();
        if (expiresAt != 0 && (expiresAt <= block.timestamp || expiresAt > block.timestamp + MAX_EXPIRY)) {
            revert BadExpiry();
        }
        if (source == Account.Vault) {
            address vault = factory.vaultOf(msg.sender);
            if (vault == address(0)) revert NoVault();
            if (!EmployeeVault(vault).isSellRouter(address(this))) revert RouterNotApproved();
        }
        if (_openOf[msg.sender].length >= MAX_OPEN_ORDERS) revert TooManyOpenOrders();

        id = ++orderCount;
        _orders[id] = Order({
            owner: msg.sender,
            expiresAt: expiresAt,
            maxSlippageBps: maxSlippageBps,
            source: source,
            proceedsTo: proceedsTo,
            status: Status.Open,
            stock: stock,
            createdAt: uint40(block.timestamp),
            amount: amount,
            limitPrice: limitPrice
        });
        _openOf[msg.sender].push(id);
        _userPos[id] = _openOf[msg.sender].length;
        _open.push(id);
        _globalPos[id] = _open.length;
        emit OrderPlaced(id, msg.sender, stock, amount, limitPrice, maxSlippageBps, expiresAt, source, proceedsTo);
    }

    /// @notice Cancel one of your open orders. Storage only, no external call.
    function cancelOrder(uint256 id) external nonReentrant {
        _cancel(id);
    }

    /// @notice Cancel several of your open orders at once.
    function cancelOrders(uint256[] calldata ids) external nonReentrant {
        for (uint256 i; i < ids.length; ++i) {
            _cancel(ids[i]);
        }
    }

    /// @notice Close an open order whose expiry has passed. Anyone may call it: it only marks the order expired
    /// and moves nothing (the tokens never left their owner).
    function expireOrder(uint256 id) external nonReentrant {
        Order storage o = _orders[id];
        if (o.status != Status.Open) revert NotOpen(o.status);
        if (!_isExpired(o)) revert NotExpired();
        _close(id, o, Status.Expired);
        emit OrderExpired(id, o.owner);
    }

    /// @notice expireOrder for several ids; ids that are not open or not expired are skipped.
    function expireOrders(uint256[] calldata ids) external nonReentrant returns (uint256 expired) {
        for (uint256 i; i < ids.length; ++i) {
            Order storage o = _orders[ids[i]];
            if (o.status != Status.Open || !_isExpired(o)) continue;
            _close(ids[i], o, Status.Expired);
            emit OrderExpired(ids[i], o.owner);
            ++expired;
        }
    }

    /// @notice Fill an open order. Only its owner, an executor the owner approved, or the keeper (unless the owner
    /// switched it off). Swaps the whole amount for at least `minUsdcOutFor(id, msg.sender)` or reverts (the order
    /// then stays open). The USDC goes to the owner's vault or wallet as the owner chose.
    function fillOrder(uint256 id) external nonReentrant returns (uint256 usdcOut) {
        Order storage o = _orders[id];
        if (o.status != Status.Open) revert NotOpen(o.status);
        if (_isExpired(o)) revert OrderHasExpired(o.expiresAt);
        Order memory m = o;
        if (!canExecute(m.owner, msg.sender)) revert NotExecutor();
        // Reverts while PriceGuard refuses the price (stale, oracle paused, sequencer).
        uint256 floor = _floor(m, _slippage(m, msg.sender));

        _close(id, o, Status.Filled); // effects before any external call: it can never be filled twice
        usdcOut = _execute(m.owner, m.stock, m.amount, floor, m.source, m.proceedsTo);
        emit OrderFilled(id, m.owner, msg.sender, m.stock, m.amount, usdcOut, floor);
    }

    // ------------------------------------------------------------------ who may fill

    /// @notice Allow or remove an extra executor for your orders (for example your own automation). Separate from
    /// the executors of SipRouter.
    function setExecutor(address executor, bool allowed) external {
        if (executor == address(0)) revert ZeroAddress();
        isExecutor[msg.sender][executor] = allowed;
        emit ExecutorSet(msg.sender, executor, allowed);
    }

    /// @notice Let the SaveEZ keeper fill your orders (the default) or not.
    function setKeeperAllowed(bool allowed) external {
        keeperBlocked[msg.sender] = !allowed;
        emit KeeperAllowedSet(msg.sender, allowed);
    }

    // ------------------------------------------------------------------ views

    /// @notice True when `caller` may fill `user`'s orders.
    function canExecute(address user, address caller) public view returns (bool) {
        return caller == user || isExecutor[user][caller] || (caller == keeper && caller != address(0) && !keeperBlocked[user]);
    }

    /// @notice True when the keeper may fill `user`'s orders.
    function keeperAllowed(address user) external view returns (bool) {
        return keeper != address(0) && !keeperBlocked[user];
    }

    function getOrder(uint256 id) external view returns (Order memory) {
        return _orders[id];
    }

    /// @notice USDC the order's limit alone requires: amount * limitPrice / 1 token, rounded up.
    function limitUsdcOut(uint256 id) public view returns (uint256) {
        Order memory m = _orders[id];
        if (m.status == Status.None) return 0;
        return _limitOut(m.stock, m.amount, m.limitPrice);
    }

    /// @notice How far below the oracle value (after the pool fee) `caller`'s fill of order `id` may go: the
    /// order's maxSlippageBps, capped at keeperMaxSlippageBps when the caller is the keeper.
    function slippageFor(uint256 id, address caller) external view returns (uint16) {
        return _slippage(_orders[id], caller);
    }

    /// @notice The minimum a fill by `caller` must get right now. Reverts while PriceGuard refuses the price.
    function minUsdcOutFor(uint256 id, address caller) external view returns (uint256) {
        Order memory m = _orders[id];
        if (m.status == Status.None) revert NotOpen(Status.None);
        return _floor(m, _slippage(m, caller));
    }

    /// @notice canFillBy for the keeper: the check the keeper bot runs before it simulates and sends a fill.
    function canFill(uint256 id) external view returns (bool ok, FillCheck reason, uint256 minUsdcOut) {
        return canFillBy(id, keeper);
    }

    /// @notice Whether `caller` can fill order `id` right now, why not, and the minimum the swap must meet. Never
    /// reverts. `Ok` still needs the pool to pay at least `minUsdcOut` (simulate fillOrder to know).
    function canFillBy(uint256 id, address caller)
        public
        view
        returns (bool ok, FillCheck reason, uint256 minUsdcOut)
    {
        Order memory m = _orders[id];
        if (m.status == Status.None) return (false, FillCheck.NoOrder, 0);
        if (m.status != Status.Open) return (false, FillCheck.NotOpen, 0);
        if (_isExpired(m)) return (false, FillCheck.Expired, 0);
        if (!canExecute(m.owner, caller)) return (false, FillCheck.NotAllowed, 0);

        uint256 limitOut = _limitOut(m.stock, m.amount, m.limitPrice);
        uint256 atOracle;
        try priceGuard.minUsdcOut(m.stock, m.amount, 0) returns (uint256 v) {
            atOracle = v;
        } catch {
            return (false, FillCheck.PriceUnavailable, 0);
        }
        uint256 oracleFloor = priceGuard.minUsdcOut(m.stock, m.amount, _slippage(m, caller));
        minUsdcOut = limitOut > oracleFloor ? limitOut : oracleFloor;
        if (atOracle < limitOut) return (false, FillCheck.LimitNotReached, minUsdcOut);

        if (m.source == Account.Vault) {
            address vault = factory.vaultOf(m.owner);
            if (vault == address(0)) return (false, FillCheck.NoVault, minUsdcOut);
            if (!EmployeeVault(vault).isSellRouter(address(this))) return (false, FillCheck.RouterNotApproved, minUsdcOut);
            if (EmployeeVault(vault).idleOf(m.stock) < m.amount) return (false, FillCheck.InsufficientBalance, minUsdcOut);
        } else {
            if (IERC20(m.stock).balanceOf(m.owner) < m.amount) return (false, FillCheck.InsufficientBalance, minUsdcOut);
            if (IERC20(m.stock).allowance(m.owner, address(this)) < m.amount) {
                return (false, FillCheck.InsufficientAllowance, minUsdcOut);
            }
        }
        return (true, FillCheck.Ok, minUsdcOut);
    }

    function openOrderCount(address user) external view returns (uint256) {
        return _openOf[user].length;
    }

    /// @notice A page of `user`'s open orders (unordered: a closed order's slot is taken by the last one).
    function openOrdersOf(address user, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory ids, Order[] memory list)
    {
        return _page(_openOf[user], offset, limit);
    }

    /// @notice Open orders of everyone, for the keeper.
    function openOrderCountAll() external view returns (uint256) {
        return _open.length;
    }

    /// @notice A page of everyone's open orders, for the keeper (unordered, like openOrdersOf).
    function openOrders(uint256 offset, uint256 limit) external view returns (uint256[] memory ids, Order[] memory list) {
        return _page(_open, offset, limit);
    }

    // ------------------------------------------------------------------ internal

    /// @dev Moves `amount` of `owner`'s `stock` from `source` into the swap and sends the USDC to `proceedsTo`.
    /// The router holds the tokens only inside this call and checks it ends with exactly what it started with.
    function _execute(
        address owner,
        address stock,
        uint256 amount,
        uint256 floor,
        Account source,
        Account proceedsTo
    ) internal returns (uint256 usdcOut) {
        address receiver = proceedsTo == Account.Vault ? factory.createVault(owner) : owner;
        IERC20 token = IERC20(stock);
        uint256 held = token.balanceOf(address(this));
        if (source == Account.Vault) {
            address vault = factory.vaultOf(owner);
            if (vault == address(0)) revert NoVault();
            // Free stock only (collateral never), and only while the owner keeps this router approved.
            EmployeeVault(vault).releaseForSale(stock, amount);
        } else {
            token.safeTransferFrom(owner, address(this), amount);
        }
        if (token.balanceOf(address(this)) != held + amount) revert BadTransfer();

        uint256 before = usdc.balanceOf(receiver);
        token.forceApprove(address(sellAdapter), amount);
        sellAdapter.swapExactStockForUsdc(stock, amount, floor, receiver);
        token.forceApprove(address(sellAdapter), 0);
        if (token.balanceOf(address(this)) != held) revert BadTransfer();
        usdcOut = usdc.balanceOf(receiver) - before;
        if (usdcOut < floor) revert BelowMinimum(usdcOut, floor);
    }

    function _cancel(uint256 id) internal {
        Order storage o = _orders[id];
        if (o.owner != msg.sender) revert NotOrderOwner();
        if (o.status != Status.Open) revert NotOpen(o.status);
        _close(id, o, Status.Cancelled);
        emit OrderCancelled(id, msg.sender);
    }

    /// @dev Marks the order closed and removes it from both open lists (swap with the last, then pop).
    function _close(uint256 id, Order storage o, Status status) internal {
        o.status = status;
        _unlist(_openOf[o.owner], _userPos, id);
        _unlist(_open, _globalPos, id);
    }

    function _unlist(uint256[] storage list, mapping(uint256 => uint256) storage pos, uint256 id) internal {
        uint256 i = pos[id] - 1;
        uint256 last = list[list.length - 1];
        if (last != id) {
            list[i] = last;
            pos[last] = i + 1;
        }
        list.pop();
        delete pos[id];
    }

    function _page(uint256[] storage list, uint256 offset, uint256 limit)
        internal
        view
        returns (uint256[] memory ids, Order[] memory orders)
    {
        if (limit > MAX_PAGE) revert PageTooLarge();
        uint256 n = list.length;
        uint256 len = offset >= n ? 0 : Math.min(n - offset, limit);
        ids = new uint256[](len);
        orders = new Order[](len);
        for (uint256 i; i < len; ++i) {
            ids[i] = list[offset + i];
            orders[i] = _orders[ids[i]];
        }
    }

    function _slippage(Order memory m, address caller) internal view returns (uint16 slippage) {
        slippage = m.maxSlippageBps;
        if (caller == keeper && caller != m.owner && slippage > keeperMaxSlippageBps) slippage = keeperMaxSlippageBps;
    }

    /// @dev max(limit, oracle value - pool fee - slippage). Reverts while PriceGuard refuses the price.
    function _floor(Order memory m, uint16 slippage) internal view returns (uint256) {
        uint256 limitOut = _limitOut(m.stock, m.amount, m.limitPrice);
        uint256 oracleFloor = priceGuard.minUsdcOut(m.stock, m.amount, slippage);
        return limitOut > oracleFloor ? limitOut : oracleFloor;
    }

    function _limitOut(address stock, uint256 amount, uint256 limitPrice) internal view returns (uint256) {
        return Math.mulDiv(amount, limitPrice, 10 ** IERC20Metadata(stock).decimals(), Math.Rounding.Ceil);
    }

    function _isExpired(Order memory m) internal view returns (bool) {
        return m.expiresAt != 0 && block.timestamp > m.expiresAt;
    }

    function _requireSupported(address stock) internal view {
        if (!factory.isSupported(stock)) revert UnsupportedStock(stock);
    }
}
