// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ISwapAdapter, IPriceAdapter} from "./interfaces/IAdapters.sol";
import {VaultFactory} from "./VaultFactory.sol";
import {EmployeeVault} from "./EmployeeVault.sol";
import {PriceGuard} from "./PriceGuard.sol";
import {FeePush} from "./libraries/FeePush.sol";

/// @title SipRouter (v2)
/// @notice SIP for everyone, no employer needed. Any wallet can buy stock into its own vault,
/// once or on a schedule. The vault, the borrowing and the risk rules are exactly the same
/// ones payroll users get.
///
/// A recurring plan (one per asset) pulls a fixed USDC amount from the user's wallet once per slot, for a
/// fixed number of buys (`buysLeft`, 1 to 520), then ends by itself (audit W-01). A slot can be run from its
/// time until half an interval later; after that it is skipped, not caught up, so two buys of one plan are
/// always at least half an interval apart (delta audit D-C-03).
/// Only the user, the SaveEZ keeper fixed at deployment (unless the user opts out) or an executor the user
/// approved may trigger a due buy (audit M-01: a stranger can no longer trigger and sandwich it in one
/// transaction). A trigger can only ever do what the plan says: that amount, that stock, into that user's
/// own vault, at a price within the user's chosen distance from a fresh oracle price (PriceGuard). No owner.
/// The keeper is a hot key, so when it triggers a buy the allowed distance is also capped by
/// `keeperMaxSlippageBps`, fixed at deployment (delta audit D-C-02): a leaked keeper key can take at most that
/// much (plus the pool fee and any oracle/pool gap) per due buy. The user and their approved executors still
/// run with the plan's own `maxSlippageBps`.
/// The only fee is a SIP fee fixed forever at deployment (at most 0.2%) on the USDC a recurring plan puts
/// into stock. One-time buys are free. A fee transfer that fails never blocks a buy (audit L-02).
contract SipRouter is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint32 public constant MIN_INTERVAL = 1 days;
    /// The first buy can be scheduled at most this far ahead.
    uint32 public constant MAX_FIRST_BUY_DELAY = 31 days;
    uint16 public constant MAX_SLIPPAGE_BPS = 1000;
    uint16 public constant MAX_SIP_FEE_BPS = 20; // the fee can never be deployed above 0.2%
    /// Most buys one plan can be set up for (10 years of weekly buys). There is no "unlimited" plan.
    uint16 public constant MAX_BUYS = 520;

    IERC20 public immutable usdc;
    VaultFactory public immutable factory;
    ISwapAdapter public immutable swapAdapter;
    /// The raw oracle (same one the guard reads), kept for the app and for one-time quotes.
    IPriceAdapter public immutable priceAdapter;
    /// Per-asset price age limits and the sequencer check for recurring buys (audit L-06).
    PriceGuard public immutable priceGuard;
    /// @notice Platform fee on USDC a recurring plan puts into stock, in basis points (15 = 0.15%). Cannot be changed.
    uint16 public immutable sipFeeBps;
    address public immutable feeRecipient;
    /// @notice The SaveEZ trigger bot. It may run any due plan unless that user opted out
    /// (setKeeperAllowed(false)). Zero means no default keeper (local tests, testnet without a bot).
    address public immutable keeper;
    /// @notice Most a buy triggered by `keeper` may fill below the oracle price (after the pool fee), whatever
    /// the plan allows. Fixed at deployment (100 = 1% on Robinhood Chain), delta audit D-C-02.
    uint16 public immutable keeperMaxSlippageBps;

    /// @dev Storage layout: slot 0 = stock + usdcPerBuy, slot 1 = the rest (22 bytes).
    /// A plan is active exactly when usdcPerBuy != 0 (then buysLeft != 0 too). An ended or cancelled plan
    /// keeps `stock`, `runsDone` and `lastBuyAt` so the app can still show the history and streak.
    struct Plan {
        address stock;
        uint96 usdcPerBuy; // 0 = no active plan
        uint32 interval; // seconds between buys
        uint40 nextBuyAt;
        uint16 maxSlippageBps; // how far below the oracle price a buy may fill
        uint16 buysLeft; // v2: buys still to run; the plan ends when it reaches 0
        uint32 runsDone; // v2: lifetime recurring buys of this asset for this user (never reset)
        uint40 lastBuyAt; // v2: time of the last recurring buy (0 = never)
    }

    /// @notice Everything the app needs about one user's plan for one asset (see planView).
    struct PlanView {
        Plan plan;
        bool active;
        /// active, its slot reached and not yet half an interval old (a slot run later is skipped)
        bool due;
        /// true when the default keeper may run this user's plans
        bool keeperAllowed;
        /// the price guard would accept the asset's oracle price right now
        bool priceOk;
        uint256 priceUpdatedAt;
        uint32 maxPriceAge;
        bool sequencerOk;
        /// USDC the remaining buys will pull (usdcPerBuy * buysLeft): what the app should approve for this plan
        uint256 usdcStillToSpend;
        /// the user's USDC allowance to this router and wallet balance
        uint256 allowance;
        uint256 balance;
        /// lifetime USDC put into this asset through this router
        uint256 invested;
    }

    /// @notice One recurring plan per asset, so a user can run several side by side.
    mapping(address user => mapping(address asset => Plan)) public planOf;
    /// @notice Lifetime USDC this user put into `asset` through this router (before any fee). Only ever grows:
    /// a running total for the portfolio's "Total put in". It moves no funds.
    mapping(address user => mapping(address asset => uint256)) public investedOf;
    /// @notice Extra executors a user approved to trigger their due plans (for example their own bot).
    mapping(address user => mapping(address executor => bool)) public isExecutor;
    /// @notice True when the user switched the default keeper off. Default false: the keeper may run plans.
    mapping(address user => bool) public keeperBlocked;
    /// @notice SIP fees that could not be sent (for example the fee wallet was blacklisted by USDC).
    /// Held here and sent only to `feeRecipient` with claimFees().
    uint256 public unpaidFees;

    error ZeroAmount();
    error ZeroAddress();
    error UnsupportedStock(address stock);
    error BadInterval();
    error BadFirstBuy();
    error BadSlippage();
    error BadBuyCount();
    error NoPlan();
    error NotDueYet(uint256 nextBuyAt);
    error BadFee();
    error NotExecutor();
    error NotFeeRecipient();

    event Invested(address indexed user, address indexed stock, uint256 usdcIn, uint256 stockOut, bool recurring);
    /// v2: also carries the number of buys and the slot the plan is now on.
    event PlanSet(
        address indexed user,
        address indexed stock,
        uint256 usdcPerBuy,
        uint32 interval,
        uint16 maxSlippageBps,
        uint16 buysLeft,
        uint40 nextBuyAt
    );
    /// v2: names the asset.
    event PlanCancelled(address indexed user, address indexed stock);
    /// v2: one recurring buy ran. `runsDone` is the user's lifetime count for this asset (streaks),
    /// `buysLeft` what remains (0 = the plan just ended), `nextBuyAt` the next slot (0 when ended).
    event PlanExecuted(
        address indexed user,
        address indexed stock,
        address indexed executor,
        uint256 usdcIn,
        uint256 stockOut,
        uint32 runsDone,
        uint16 buysLeft,
        uint40 nextBuyAt
    );
    event PlanEnded(address indexed user, address indexed stock, uint32 runsDone);
    event ExecutorSet(address indexed user, address indexed executor, bool allowed);
    event KeeperAllowedSet(address indexed user, bool allowed);
    event SipFeePaid(address indexed user, uint256 feeUsdc);
    /// The fee transfer failed; the fee is kept aside for claimFees().
    event FeeDeferred(address indexed user, uint256 feeUsdc);
    event FeesClaimed(address indexed to, uint256 amount);

    constructor(
        IERC20 usdc_,
        VaultFactory factory_,
        ISwapAdapter swapAdapter_,
        PriceGuard priceGuard_,
        address feeRecipient_,
        uint16 sipFeeBps_,
        address keeper_,
        uint16 keeperMaxSlippageBps_
    ) {
        if (sipFeeBps_ > MAX_SIP_FEE_BPS) revert BadFee();
        if (sipFeeBps_ > 0 && feeRecipient_ == address(0)) revert BadFee();
        if (address(priceGuard_) == address(0)) revert ZeroAddress();
        if (keeperMaxSlippageBps_ == 0 || keeperMaxSlippageBps_ > MAX_SLIPPAGE_BPS) revert BadSlippage();
        keeperMaxSlippageBps = keeperMaxSlippageBps_;
        sipFeeBps = sipFeeBps_;
        feeRecipient = feeRecipient_;
        usdc = usdc_;
        factory = factory_;
        swapAdapter = swapAdapter_;
        priceGuard = priceGuard_;
        priceAdapter = priceGuard_.priceAdapter();
        keeper = keeper_;
    }

    // ------------------------------------------------------------------ one-time buy

    /// @notice One-time buy: `usdcAmount` from the caller's wallet into `stock` in the caller's own vault.
    /// No SIP fee. `minStockOut` is the least stock to receive.
    function invest(address stock, uint256 usdcAmount, uint256 minStockOut)
        external
        nonReentrant
        returns (uint256 stockOut)
    {
        _requireSupported(stock);
        stockOut = _buy(msg.sender, stock, usdcAmount, minStockOut, false);
        emit Invested(msg.sender, stock, usdcAmount, stockOut, false);
    }

    // ------------------------------------------------------------------ recurring plans

    /// @notice Start or change a recurring plan. The caller must also approve this contract to spend their
    /// USDC (ideally exactly usdcPerBuy * buysLeft, summed over their plans).
    /// @param firstBuyAt when the first buy is due, for example next Monday 11:00 New York time, so buys
    /// land while the stock market is open. 0 or a past time means now for a new plan; for an existing active
    /// plan, 0 keeps its current slot (audit L-03). Later buys keep the same slot: every `interval` after it.
    /// Neither a new plan nor an edit ever schedules a buy sooner than one `interval` after the last recurring
    /// buy of this asset, also after a cancel or an ended plan (delta audit D-C-11).
    /// @param buysLeft how many buys to run before the plan ends by itself, 1 to MAX_BUYS (520). On an edit it
    /// replaces the remaining count. runsDone and lastBuyAt are kept.
    function setPlan(
        address stock,
        uint96 usdcPerBuy,
        uint32 interval,
        uint16 maxSlippageBps,
        uint40 firstBuyAt,
        uint16 buysLeft
    ) external {
        _requireSupported(stock);
        if (usdcPerBuy == 0) revert ZeroAmount();
        if (interval < MIN_INTERVAL) revert BadInterval();
        if (maxSlippageBps > MAX_SLIPPAGE_BPS) revert BadSlippage();
        if (buysLeft == 0 || buysLeft > MAX_BUYS) revert BadBuyCount();
        if (firstBuyAt > block.timestamp + MAX_FIRST_BUY_DELAY) revert BadFirstBuy();

        Plan storage p = planOf[msg.sender][stock];
        // Edit of an active plan: stay on the current slot unless a new one is given. New plan: the given time,
        // or now. Either way, never a second buy within one interval of the last one (kept after a cancel).
        uint40 first = p.usdcPerBuy != 0 && firstBuyAt == 0 ? p.nextBuyAt : _notPast(firstBuyAt);
        if (p.lastBuyAt != 0 && first < uint256(p.lastBuyAt) + interval) first = p.lastBuyAt + interval;
        p.stock = stock;
        p.usdcPerBuy = usdcPerBuy;
        p.interval = interval;
        p.nextBuyAt = first;
        p.maxSlippageBps = maxSlippageBps;
        p.buysLeft = buysLeft;
        emit PlanSet(msg.sender, stock, usdcPerBuy, interval, maxSlippageBps, buysLeft, first);
    }

    /// @notice Stop the plan for `stock`. Its history (runsDone, lastBuyAt) is kept for the app.
    function cancelPlan(address stock) external {
        _deactivate(planOf[msg.sender][stock]);
        emit PlanCancelled(msg.sender, stock);
    }

    /// @notice Allow or remove an extra executor for your plans (for example your own automation).
    function setExecutor(address executor, bool allowed) external {
        if (executor == address(0)) revert ZeroAddress();
        isExecutor[msg.sender][executor] = allowed;
        emit ExecutorSet(msg.sender, executor, allowed);
    }

    /// @notice Let the SaveEZ keeper run your due plans (the default) or not. With it off, only you and the
    /// executors you approved can run them.
    function setKeeperAllowed(bool allowed) external {
        keeperBlocked[msg.sender] = !allowed;
        emit KeeperAllowedSet(msg.sender, allowed);
    }

    /// @notice Run `user`'s plan for `stock` if it is due. Only the user, the keeper (unless the user opted
    /// out) or an executor the user approved. Reverts (and can be retried later) if the oracle price is too
    /// old for this asset, the token's oracle is paused, the sequencer is down or just restarted, or the
    /// market price is further from the oracle price than allowed (the plan's slippage; for the keeper, at most
    /// keeperMaxSlippageBps). A slot more than half an interval old is skipped: NotDueYet(next slot).
    function executePlan(address user, address stock) external nonReentrant returns (uint256 stockOut) {
        if (!canExecute(user, msg.sender)) revert NotExecutor();
        Plan storage p = planOf[user][stock];
        if (p.usdcPerBuy == 0) revert NoPlan();
        if (block.timestamp < p.nextBuyAt) revert NotDueYet(p.nextBuyAt);
        // Stay on the chosen slot (same weekday and time): `slot` is the latest one reached. Run late by more
        // than half an interval, it is skipped (not caught up), so the next buy is never seconds away
        // (delta audit D-C-03). After a buy the plan moves to the first slot strictly after now.
        (uint256 slot, bool late) = _latestSlot(p);
        uint40 next = uint40(slot + p.interval);
        if (late) revert NotDueYet(next);

        uint256 amount = p.usdcPerBuy;
        uint16 slippage = slippageFor(user, stock, msg.sender);
        uint16 left = p.buysLeft - 1;
        uint32 runs = p.runsDone + 1;
        p.runsDone = runs;
        p.lastBuyAt = uint40(block.timestamp);
        if (left == 0) {
            _deactivate(p);
            next = 0;
        } else {
            p.buysLeft = left;
            p.nextBuyAt = next;
        }

        uint256 net = amount - (amount * sipFeeBps) / 10_000;
        // Reverts on a stale price or a sequencer outage; the whole run (including the countdown) is undone.
        uint256 minOut = priceGuard.minOut(stock, net, slippage);
        stockOut = _buy(user, stock, amount, minOut, true);
        emit Invested(user, stock, amount, stockOut, true);
        emit PlanExecuted(user, stock, msg.sender, amount, stockOut, runs, left, next);
        if (left == 0) emit PlanEnded(user, stock, runs);
    }

    /// @notice Send SIP fees that could not be sent at the time to the fixed fee recipient. Only the fee
    /// recipient may call it, and the money can only go to the fee recipient.
    function claimFees() external nonReentrant returns (uint256 amount) {
        if (msg.sender != feeRecipient) revert NotFeeRecipient();
        amount = unpaidFees;
        if (amount == 0) revert ZeroAmount();
        unpaidFees = 0;
        usdc.safeTransfer(feeRecipient, amount);
        emit FeesClaimed(feeRecipient, amount);
    }

    // ------------------------------------------------------------------ views

    /// @notice True when `caller` may trigger `user`'s due plans.
    function canExecute(address user, address caller) public view returns (bool) {
        return caller == user || isExecutor[user][caller] || (caller == keeper && !keeperBlocked[user]);
    }

    /// @notice How far below the oracle price (after the pool fee) `caller`'s run of `user`'s plan in `stock` may
    /// fill: the plan's own maxSlippageBps, capped at keeperMaxSlippageBps when the caller is the keeper.
    function slippageFor(address user, address stock, address caller) public view returns (uint16 slippage) {
        slippage = planOf[user][stock].maxSlippageBps;
        if (caller == keeper && caller != user && slippage > keeperMaxSlippageBps) slippage = keeperMaxSlippageBps;
    }

    /// @notice True when the default keeper may run `user`'s plans.
    function keeperAllowed(address user) external view returns (bool) {
        return keeper != address(0) && !keeperBlocked[user];
    }

    /// @notice Oldest oracle price (seconds) a recurring buy of `asset` may use.
    function maxPriceAgeOf(address asset) external view returns (uint32) {
        return priceGuard.maxPriceAgeOf(asset);
    }

    /// @notice Stock that `usdcAmount` buys at exactly the oracle price (no age check; for display and
    /// for the minimum of one-time buys).
    function quoteAtOracle(address stock, uint256 usdcAmount) public view returns (uint256) {
        return priceGuard.quote(stock, usdcAmount);
    }

    /// @notice Everything the app shows for `user`'s plan in `stock`: the plan, whether it is due, whether
    /// the keeper may run it, whether the price is fresh enough now, and what it still needs from the wallet.
    function planView(address user, address stock) public view returns (PlanView memory v) {
        v.plan = planOf[user][stock];
        v.active = v.plan.usdcPerBuy != 0;
        if (v.active && block.timestamp >= v.plan.nextBuyAt) {
            (, bool late) = _latestSlot(v.plan);
            v.due = !late;
        }
        v.keeperAllowed = keeper != address(0) && !keeperBlocked[user];
        (v.priceOk, v.priceUpdatedAt, v.maxPriceAge, v.sequencerOk) = priceGuard.priceStatus(stock);
        v.usdcStillToSpend = uint256(v.plan.usdcPerBuy) * v.plan.buysLeft;
        v.allowance = usdc.allowance(user, address(this));
        v.balance = usdc.balanceOf(user);
        v.invested = investedOf[user][stock];
    }

    /// @notice planView for several assets at once.
    function planViews(address user, address[] calldata stocks) external view returns (PlanView[] memory views) {
        views = new PlanView[](stocks.length);
        for (uint256 i; i < stocks.length; ++i) {
            views[i] = planView(user, stocks[i]);
        }
    }

    // ------------------------------------------------------------------ internal

    /// @dev Only recurring buys pay the SIP fee; a one-time buy is free.
    function _buy(address user, address stock, uint256 usdcAmount, uint256 minStockOut, bool chargeFee)
        internal
        returns (uint256 stockOut)
    {
        if (usdcAmount == 0) revert ZeroAmount();
        address vault = factory.createVault(user);
        usdc.safeTransferFrom(user, address(this), usdcAmount);
        uint256 fee = chargeFee ? (usdcAmount * sipFeeBps) / 10_000 : 0;
        if (fee > 0) {
            usdcAmount -= fee;
            emit SipFeePaid(user, fee);
            // Never let the fee transfer block the buy (audit L-02).
            if (!FeePush.tryTransfer(usdc, feeRecipient, fee)) {
                unpaidFees += fee;
                emit FeeDeferred(user, fee);
            }
        }
        uint256 beforeBal = IERC20(stock).balanceOf(address(this));
        usdc.forceApprove(address(swapAdapter), usdcAmount);
        swapAdapter.swapExactUsdcForStock(stock, usdcAmount, minStockOut, address(this));
        usdc.forceApprove(address(swapAdapter), 0);
        stockOut = IERC20(stock).balanceOf(address(this)) - beforeBal;
        if (stockOut == 0 || stockOut < minStockOut) revert ZeroAmount();
        investedOf[user][stock] += usdcAmount + fee;
        IERC20(stock).forceApprove(vault, stockOut);
        EmployeeVault(vault).depositStock(stock, stockOut);
    }

    /// @dev Ends a plan but keeps its asset and history (runsDone, lastBuyAt).
    function _deactivate(Plan storage p) internal {
        p.usdcPerBuy = 0;
        p.interval = 0;
        p.nextBuyAt = 0;
        p.maxSlippageBps = 0;
        p.buysLeft = 0;
    }

    /// @dev For an active plan whose nextBuyAt is reached: the latest slot reached (nextBuyAt plus whole
    /// intervals) and whether it is more than half an interval old (then it is skipped).
    function _latestSlot(Plan memory p) internal view returns (uint256 slot, bool late) {
        slot = p.nextBuyAt + ((block.timestamp - p.nextBuyAt) / p.interval) * p.interval;
        late = block.timestamp - slot > p.interval / 2;
    }

    function _notPast(uint40 t) internal view returns (uint40) {
        return t < block.timestamp ? uint40(block.timestamp) : t;
    }

    /// @dev Any listed asset can be bought, including invest-only ones.
    function _requireSupported(address stock) internal view {
        if (!factory.isSupported(stock)) revert UnsupportedStock(stock);
    }
}
