// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {BaseTest} from "../../Base.t.sol";
import {ISwapAdapter, IPriceAdapter} from "../../../src/interfaces/IAdapters.sol";
import {ChainlinkPriceAdapter} from "../../../src/adapters/ChainlinkPriceAdapter.sol";
import {MockPriceFeed, MockUSDC, MockSwapAdapter} from "../../../src/mocks/Mocks.sol";
import {VaultFactory} from "../../../src/VaultFactory.sol";
import {EmployeeVault} from "../../../src/EmployeeVault.sol";
import {SipRouter} from "../../../src/SipRouter.sol";
import {Payroll} from "../../../src/Payroll.sol";
import {PriceGuard} from "../../../src/PriceGuard.sol";
import {LossySwapAdapter} from "../../mocks/TestFeeds.sol";

// =====================================================================================================
// DELTA AUDIT PoCs (test/audit/delta). Each test is named after its finding id in
// docs/audit/DELTA-CONTRACTS.md. They were written to PASS while the described behaviour was present and
// have been FLIPPED with the fixes ("Fix status" in the report): each now asserts the fixed behaviour.
// D-C-09 was accepted, so its test still documents the accepted behaviour.
// =====================================================================================================

/// @dev Stand-in for a Robinhood stock token: 18 decimals, mintable by anyone (test only) and the
/// `oraclePaused()` flag Robinhood raises around corporate actions (selector 0x7706ba52). `breakFlag` makes the
/// call revert, to prove PriceGuard fails closed for a token that had the flag at deployment.
contract CorpActionToken is ERC20 {
    bool internal _oraclePaused;
    bool internal _broken;

    constructor() ERC20("Robinhood Test", "RHT") {}

    function oraclePaused() external view returns (bool) {
        require(!_broken, "flag unavailable");
        return _oraclePaused;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setOraclePaused(bool p) external {
        _oraclePaused = p;
    }

    function breakFlag(bool b) external {
        _broken = b;
    }
}

/// @dev A Uniswap-like pool stand-in that fills at a settable "pool" price (8 decimals USD per token),
/// independent of the Chainlink feed. Lets a test model a pool that trades away from the oracle.
contract PoolAtPrice is ISwapAdapter {
    IERC20 public immutable usdc;
    uint256 public poolPrice; // 8 decimals

    constructor(IERC20 usdc_, uint256 price_) {
        usdc = usdc_;
        poolPrice = price_;
    }

    function setPoolPrice(uint256 p) external {
        poolPrice = p;
    }

    function swapExactUsdcForStock(address stock, uint256 usdcIn, uint256 minStockOut, address to)
        external
        returns (uint256 stockOut)
    {
        stockOut = Math.mulDiv(usdcIn, 1e18 * 1e8, poolPrice * 1e6);
        require(stockOut >= minStockOut, "slippage");
        usdc.transferFrom(msg.sender, address(this), usdcIn);
        CorpActionToken(stock).mint(to, stockOut);
    }
}

/// D-C-01, D-C-02 and D-C-03: SipRouter + PriceGuard on a token with a corporate-action flag.
contract DeltaGuardPoC is Test {
    MockUSDC internal usdc;
    CorpActionToken internal token;
    MockPriceFeed internal feed;
    PriceGuard internal guard;
    VaultFactory internal factory;
    PoolAtPrice internal pool;
    SipRouter internal router;

    address internal keeper = makeAddr("keeper");
    address internal alice = makeAddr("alice");
    uint16 internal constant KEEPER_CAP = 100; // the Robinhood deployment value (1%)

    function setUp() public {
        vm.warp(1_794_000_000);
        usdc = new MockUSDC();
        token = new CorpActionToken();
        feed = new MockPriceFeed(100e8, address(this)); // 100 USD
        address[] memory tokens = new address[](1);
        address[] memory feeds = new address[](1);
        uint32[] memory ages = new uint32[](1);
        tokens[0] = address(token);
        feeds[0] = address(feed);
        ages[0] = 26 hours; // the Robinhood deployment value
        ChainlinkPriceAdapter pa = new ChainlinkPriceAdapter(tokens, feeds);
        // PoolAtPrice charges no fee, so the guard allows for none.
        guard = new PriceGuard(
            IPriceAdapter(address(pa)), IERC20Metadata(address(usdc)), tokens, ages, new uint24[](1), address(0)
        );
        address[] memory adapters = new address[](1);
        factory = new VaultFactory(tokens, adapters, address(0), address(0), 0, 0);
        pool = new PoolAtPrice(IERC20(address(usdc)), 100e8);
        router = new SipRouter(IERC20(address(usdc)), factory, pool, guard, address(0), 0, keeper, KEEPER_CAP);
    }

    function _user(address u, uint16 slippageBps) internal {
        usdc.mint(u, 10_000e6);
        vm.startPrank(u);
        usdc.approve(address(router), type(uint256).max);
        router.setPlan(address(token), uint96(1_000e6), 7 days, slippageBps, 0, 52);
        vm.stopPrank();
    }

    /// D-C-01 (fixed): while the token says its oracle must not be trusted (corporate action in progress),
    /// PriceGuard refuses the guarded price, so neither the keeper nor the user can run the buy at a transitional
    /// feed value. Once the flag drops, the buy runs at the fair price.
    function test_D_C_01_oraclePausedIgnored_guardedBuyAtHalfValue() public {
        _user(alice, 100); // 1% slippage, the app default
        assertTrue(guard.hasOraclePauseFlag(address(token)), "the token's flag was found at deployment");
        token.setOraclePaused(true);
        feed.setPrice(200e8); // transitional / wrong feed value, fresh timestamp
        pool.setPoolPrice(200e8); // the pool is pushed to the oracle (or simply mispriced during the action)

        (bool ok,,,) = guard.priceStatus(address(token));
        assertFalse(ok, "guard reports the price as not usable");
        assertTrue(guard.isOraclePaused(address(token)));
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(token)));
        guard.minOut(address(token), 1_000e6, 100);

        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(token)));
        router.executePlan(alice, address(token));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(token)));
        router.executePlan(alice, address(token));
        assertFalse(router.planView(alice, address(token)).priceOk, "the app and keeper see the pause");

        // Corporate action over: correct price, flag down, the same slot runs at the fair price.
        token.setOraclePaused(false);
        feed.setPrice(100e8);
        pool.setPoolPrice(100e8);
        vm.prank(keeper);
        assertEq(router.executePlan(alice, address(token)), 10e18, "10 tokens for 1,000 USDC at 100 USD");
    }

    /// D-C-01 (fixed): a token that had the flag at deployment but whose flag call now reverts is treated as
    /// paused (fail closed).
    function test_D_C_01_flagCallReverts_failsClosed() public {
        _user(alice, 100);
        token.breakFlag(true);
        assertTrue(guard.isOraclePaused(address(token)));
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(PriceGuard.OraclePaused.selector, address(token)));
        router.executePlan(alice, address(token));
    }

    /// D-C-02 (fixed): the keeper is still an immutable address, but a buy it triggers may fill at most
    /// KEEPER_CAP (1%) below the oracle, whatever the plan allows. A leaked key pushing the pool 11.1% gets every
    /// keeper run refused; pushing it to just inside 1% takes at most ~1% per buy. The users themselves (and the
    /// executors they approved) keep their own 10%.
    function test_D_C_02_compromisedKeeper_extractsSlippageFromEveryDuePlan() public {
        address[3] memory users = [makeAddr("u1"), makeAddr("u2"), makeAddr("u3")];
        for (uint256 i; i < 3; ++i) {
            _user(users[i], 1000); // 10%, the contract maximum
            assertEq(router.slippageFor(users[i], address(token), keeper), KEEPER_CAP);
            assertEq(router.slippageFor(users[i], address(token), users[i]), 1000);
        }
        // Attacker pushes the pool 11.1% above the oracle (first leg of the sandwich): every keeper run is refused.
        pool.setPoolPrice(111.1e8);
        for (uint256 i; i < 3; ++i) {
            vm.prank(keeper);
            vm.expectRevert(bytes("slippage"));
            router.executePlan(users[i], address(token));
        }
        // The most a leaked key can still do: push the pool to just inside the 1% cap.
        pool.setPoolPrice(101e8);
        uint256 lost;
        for (uint256 i; i < 3; ++i) {
            vm.prank(keeper);
            uint256 out = router.executePlan(users[i], address(token));
            lost += 10e18 - out; // fair is 10 tokens per 1,000 USDC
        }
        assertLe(lost, 3 * 0.1e18, "at most 1% of each buy");
        assertEq(router.keeper(), keeper);
        assertEq(router.keeperMaxSlippageBps(), KEEPER_CAP);

        // Next slot: the user's own trigger (or an approved executor) still uses the plan's 10%.
        vm.warp(block.timestamp + 7 days);
        feed.setPrice(100e8);
        pool.setPoolPrice(111.1e8);
        address bot = makeAddr("users-own-bot");
        vm.prank(users[0]);
        router.setExecutor(bot, true);
        assertEq(router.slippageFor(users[0], address(token), bot), 1000);
        vm.prank(bot);
        assertGt(router.executePlan(users[0], address(token)), 9e18);
        vm.prank(users[1]);
        assertGt(router.executePlan(users[1], address(token)), 9e18);
    }

    /// D-C-02: the cap is fixed at deployment and must be between 1 bps and the contract maximum.
    function test_D_C_02_keeperCap_boundsAtDeployment() public {
        try new SipRouter(IERC20(address(usdc)), factory, pool, guard, address(0), 0, keeper, 0) returns (SipRouter) {
            revert("expected the constructor to revert");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(SipRouter.BadSlippage.selector));
        }
        try new SipRouter(IERC20(address(usdc)), factory, pool, guard, address(0), 0, keeper, 1001) returns (SipRouter) {
            revert("expected the constructor to revert");
        } catch (bytes memory err) {
            assertEq(err, abi.encodeWithSelector(SipRouter.BadSlippage.selector));
        }
    }

    /// D-C-03 (fixed): a run that arrives more than half an interval after its slot is refused (the slot is
    /// skipped, not caught up) with the next slot, so a late buy can never be followed by another seconds later.
    function test_D_C_03_lateRunThenNextSlot_twoBuysOneSecondApart() public {
        usdc.mint(alice, 10_000e6);
        vm.startPrank(alice);
        usdc.approve(address(router), type(uint256).max);
        router.setPlan(address(token), uint96(100e6), 1 days, 100, 0, 10); // daily, first slot now = T
        vm.stopPrank();
        uint256 t0 = block.timestamp;

        vm.warp(t0 + 1 days - 1); // one second before the next slot (for example Sunday's slot run on Monday)
        feed.setPrice(100e8);
        assertFalse(router.planView(alice, address(token)).due, "a slot this late is not due");
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, t0 + 1 days));
        router.executePlan(alice, address(token));
        vm.warp(t0 + 1 days); // one second later: the next slot, on time
        vm.prank(keeper);
        router.executePlan(alice, address(token));

        (,,, uint40 nextBuyAt,, uint16 buysLeft, uint32 runsDone, uint40 lastBuyAt) = router.planOf(alice, address(token));
        assertEq(runsDone, 1, "one buy");
        assertEq(buysLeft, 9);
        assertEq(lastBuyAt, t0 + 1 days);
        assertEq(nextBuyAt, t0 + 2 days);
    }
}

/// D-C-05 / D-C-09: fee accounting in EmployeeVault, on the real Morpho Blue bytecode.
contract DeltaVaultFeePoC is BaseTest {
    address internal feeWallet = makeAddr("feeWallet");
    VaultFactory internal feeFactory;

    function setUp() public override {
        super.setUp();
        address[] memory tokens = new address[](2);
        address[] memory adapters = new address[](2);
        tokens[0] = address(stock);
        tokens[1] = address(eth);
        adapters[0] = address(adapter);
        adapters[1] = address(ethAdapter);
        // 20 bps borrow and earn fees (the cap) so the numbers are easy to read.
        feeFactory = new VaultFactory(tokens, adapters, address(yieldAdapter), feeWallet, 20, 20);
    }

    /// D-C-09 (ACCEPTED, first reported as I-01 in docs/audit/CONTRACTS.md, unchanged): repaying at Morpho
    /// directly (onBehalf = vault) and then using the vault forgets the borrow fee: `_accrueBorrowFee` zeroes
    /// `borrowFeeOwed` whenever the debt is 0. Only fee revenue (10 bps a year) is lost; users are never harmed.
    function test_D_C_09_borrowFeeEvadedByRepayingAtMorpho() public {
        vm.prank(demoAdmin);
        stock.mint(alice, 100 * S); // 35,000 USD of stock
        EmployeeVault v = EmployeeVault(feeFactory.createVault(alice));
        vm.startPrank(alice);
        stock.approve(address(v), type(uint256).max);
        v.depositStock(address(stock), 100 * S);
        v.borrow(address(stock), 100 * S, 5_000 * U, alice);
        vm.stopPrank();

        vm.warp(block.timestamp + 365 days);
        uint256 feeDue = v.borrowFeeOf(address(stock));
        assertGt(feeDue, 10 * U, "about 0.2% of the loan is owed to SaveEZ");

        // Alice repays the loan at Morpho herself, on behalf of her vault.
        morpho.accrueInterest(params);
        (, uint128 shares,) = morpho.position(adapter.marketId(), address(v));
        usdc.mint(alice, 10_000 * U);
        vm.startPrank(alice);
        usdc.approve(MORPHO, type(uint256).max);
        morpho.repay(params, 0, shares, address(v), "");
        // Then she takes all her stock out through the vault. No fee is ever paid.
        v.withdraw(address(stock), 100 * S, alice);
        vm.stopPrank();

        assertEq(usdc.balanceOf(feeWallet), 0, "fee recipient got nothing");
        assertEq(v.borrowFeeOf(address(stock)), 0, "fee owed is gone");
        assertEq(stock.balanceOf(alice), 100 * S);
    }

    /// D-C-05 (fixed): a partial stopEarning takes the withdrawal out of the interest first, so taking out only
    /// interest leaves `earnPrincipal` (the earn-fee base) whole.
    function test_D_C_05_partialStopEarningShrinksFeeBase() public {
        usdc.mint(alice, 10_000 * U);
        EmployeeVault v = EmployeeVault(feeFactory.createVault(alice));
        vm.startPrank(alice);
        usdc.approve(address(v), type(uint256).max);
        v.earn(10_000 * U);
        vm.stopPrank();

        // 10% interest appears in the yield vault over a year.
        usdc.mint(address(yieldVault), 1_000 * U);
        vm.warp(block.timestamp + 365 days);

        // Alice takes out only (about) the interest.
        vm.prank(alice);
        v.stopEarning(980 * U, alice);
        assertGe(v.earningBalance(), 10_000 * U - 2, "all of the principal is still earning");
        // (1 wei of share rounding in the yield vault may count as principal)
        assertApproxEqAbs(v.earnPrincipal(), 10_000 * U, 2, "and the fee base is still the whole principal");
    }
}

/// D-C-06: an emergency rule with maxSlippageBps below the pool's own fee could never fill. Fixed: the rule
/// must allow at least MIN_EMERGENCY_SLIPPAGE_BPS (0.5%), and with that it fills on a 0.05% pool.
contract DeltaEmergencyPoC is BaseTest {
    function test_D_C_06_emergencyRuleWithZeroSlippageNeverFills() public {
        // A pool that fills 5 bps under the oracle (a 0.05% Uniswap fee tier, no price impact).
        LossySwapAdapter pool = new LossySwapAdapter(swapAdapter, IERC20(address(usdc)));
        pool.setLossBps(5);
        vm.prank(demoAdmin);
        stock.setMinter(address(pool), true);
        Payroll p2 = new Payroll(IERC20(address(usdc)), factory, pool, address(0), 0, 1 days, guard);
        vm.prank(employer);
        usdc.approve(address(p2), type(uint256).max);

        EmployeeVault vault = _aliceWithLoan(200 * U);
        uint256 collBefore = vault.collateralOf(address(stock));

        // A rule with 0 (or anything under 0.5%) slippage is refused instead of silently doing nothing.
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Payroll.EmergencySlippageTooLow.selector, uint16(50)));
        p2.setEmergencyRule(address(stock), 5000, 10e18, 0);
        vm.expectRevert(abi.encodeWithSelector(Payroll.EmergencySlippageTooLow.selector, uint16(50)));
        p2.setEmergencyRule(address(stock), 5000, 10e18, 49);
        p2.setEmergencyRule(address(stock), 5000, 10e18, 50); // the least allowed
        vm.stopPrank();
        assertTrue(p2.emergencyActive(alice));

        address[] memory emps = new address[](1);
        uint256[] memory amts = new uint256[](1);
        emps[0] = alice;
        amts[0] = 1_000 * U;
        vm.prank(employer);
        uint256 runId = p2.depositAndCreateRun(1_000 * U, emps, amts);

        uint256 bankBefore = usdc.balanceOf(aliceBank);
        vm.prank(alice);
        p2.claim(runId, aliceBank, 0);
        assertEq(usdc.balanceOf(aliceBank) - bankBefore, 500 * U, "half paid in USDC");
        assertGt(vault.collateralOf(address(stock)), collBefore, "the emergency share became collateral");
    }
}

/// D-C-07: the recurring-buy floor ignored the pool's own fee. Fixed: PriceGuard measures the floor after the
/// asset's pool fee, so on a 1% fee-tier pool (MSTR, GME, DELL) the app's default 1% plan fills while the pool
/// trades at the oracle.
contract DeltaFeeTierPoC is BaseTest {
    function test_D_C_07_onePercentPoolNeverFillsDefaultPlan() public {
        LossySwapAdapter pool = new LossySwapAdapter(swapAdapter, IERC20(address(usdc)));
        pool.setLossBps(101); // 1% pool fee + 0.01% price impact, pool price at the oracle
        vm.prank(demoAdmin);
        stock.setMinter(address(pool), true);
        address keeper = makeAddr("keeper");
        // The guard knows the stock's pool is the 1% tier (the deploy script checks it equals the adapter's).
        address[] memory tokens = new address[](2);
        uint32[] memory ages = new uint32[](2);
        uint24[] memory fees = new uint24[](2);
        tokens[0] = address(stock);
        tokens[1] = address(eth);
        ages[0] = type(uint32).max;
        ages[1] = type(uint32).max;
        fees[0] = 10_000;
        PriceGuard g = new PriceGuard(
            IPriceAdapter(address(priceAdapter)), IERC20Metadata(address(usdc)), tokens, ages, fees, address(0)
        );
        SipRouter r = new SipRouter(IERC20(address(usdc)), factory, pool, g, address(0), 0, keeper, 100);
        usdc.mint(alice, 1_000 * U);
        vm.startPrank(alice);
        usdc.approve(address(r), type(uint256).max);
        r.setPlan(address(stock), uint96(100 * U), 1 days, 100, 0, 10); // PLAN_SLIPPAGE_BPS = 100 in the app
        vm.stopPrank();
        vm.prank(keeper);
        uint256 out = r.executePlan(alice, address(stock));
        assertEq(out, (swapAdapter.quote(address(stock), 100 * U) * (10_000 - 101)) / 10_000, "filled");
    }
}
