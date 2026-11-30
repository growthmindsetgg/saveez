// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// =============================================================================
//  AUDIT FIX REGRESSION TESTS (docs/audit/CONTRACTS.md, "Fix status").
//  Each test replays an original proof of concept (formerly test/audit/AuditPoC.t.sol)
//  and asserts the FIXED behaviour.
// =============================================================================

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {BaseTest} from "../Base.t.sol";
import {EmployeeVault} from "../../src/EmployeeVault.sol";
import {VaultFactory} from "../../src/VaultFactory.sol";
import {SipRouter} from "../../src/SipRouter.sol";
import {Payroll} from "../../src/Payroll.sol";
import {PriceGuard} from "../../src/PriceGuard.sol";
import {UniswapV3SwapAdapter} from "../../src/adapters/UniswapV3SwapAdapter.sol";
import {MorphoLendingAdapter} from "../../src/adapters/MorphoLendingAdapter.sol";
import {ERC4626YieldAdapter} from "../../src/adapters/ERC4626YieldAdapter.sol";
import {FeedOracle, IAggregatorV3} from "../../src/adapters/ChainlinkPriceAdapter.sol";
import {IPriceAdapter} from "../../src/interfaces/IAdapters.sol";
import {MarketParams} from "../../src/interfaces/IMorpho.sol";
import {MockSwapAdapter, MockYieldVault} from "../../src/mocks/Mocks.sol";
import {BlacklistUSDC} from "../mocks/TestFeeds.sol";

interface ISwapCallback {
    function uniswapV3SwapCallback(int256 amount0Delta, int256 amount1Delta, bytes calldata data) external;
}

/// @dev Minimal constant-product pool with the Uniswap v3 swap + callback interface. No swap fee is charged;
/// `fee` is only the tier it is registered under in MockV3Factory.
contract MockCLPool {
    address public immutable token0;
    address public immutable token1;
    uint24 public constant fee = 500;

    constructor(address a, address b) {
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function quote(bool zeroForOne, uint256 amountIn) public view returns (uint256) {
        (address tIn, address tOut) = zeroForOne ? (token0, token1) : (token1, token0);
        uint256 rIn = IERC20(tIn).balanceOf(address(this));
        uint256 rOut = IERC20(tOut).balanceOf(address(this));
        return (rOut * amountIn) / (rIn + amountIn);
    }

    function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160, bytes calldata data)
        external
        returns (int256 amount0, int256 amount1)
    {
        require(amountSpecified > 0, "exact in only");
        uint256 amountIn = uint256(amountSpecified);
        (address tIn, address tOut) = zeroForOne ? (token0, token1) : (token1, token0);
        uint256 rIn = IERC20(tIn).balanceOf(address(this));
        uint256 out = quote(zeroForOne, amountIn);
        IERC20(tOut).transfer(recipient, out);
        (amount0, amount1) = zeroForOne ? (int256(amountIn), -int256(out)) : (-int256(out), int256(amountIn));
        ISwapCallback(msg.sender).uniswapV3SwapCallback(amount0, amount1, data);
        require(IERC20(tIn).balanceOf(address(this)) >= rIn + amountIn, "not paid");
    }
}

/// @dev Stand-in for the canonical Uniswap v3 factory: getPool(a, b, fee) in either token order.
contract MockV3Factory {
    mapping(address => mapping(address => mapping(uint24 => address))) public getPool;

    function register(address pool) external {
        address t0 = MockCLPool(pool).token0();
        address t1 = MockCLPool(pool).token1();
        uint24 f = MockCLPool(pool).fee();
        getPool[t0][t1][f] = pool;
        getPool[t1][t0][f] = pool;
    }
}

/// @dev The original attacker: front-run, trigger the victim's recurring buy, back-run, in one transaction.
contract Sandwicher {
    MockCLPool internal immutable pool;
    SipRouter internal immutable router;
    address internal immutable usdc;
    address internal immutable stock;

    constructor(MockCLPool pool_, SipRouter router_, address usdc_, address stock_) {
        pool = pool_;
        router = router_;
        usdc = usdc_;
        stock = stock_;
    }

    function attack(address victim, uint256 frontRunUsdc) external {
        bool usdcIs0 = pool.token0() == usdc;
        pool.swap(address(this), usdcIs0, int256(frontRunUsdc), 0, "");
        router.executePlan(victim, stock);
        pool.swap(address(this), !usdcIs0, int256(IERC20(stock).balanceOf(address(this))), 0, "");
    }

    function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        require(msg.sender == address(pool), "pool only");
        if (a0 > 0) IERC20(pool.token0()).transfer(msg.sender, uint256(a0));
        if (a1 > 0) IERC20(pool.token1()).transfer(msg.sender, uint256(a1));
    }
}

contract AuditFixesTest is BaseTest {
    address internal treasury = makeAddr("treasury");
    address internal keeper = makeAddr("keeper");

    function _poolRouter(uint256 stockInPool) internal returns (MockCLPool pool, SipRouter router) {
        pool = new MockCLPool(address(usdc), address(stock));
        usdc.mint(address(pool), 350_000 * U);
        vm.prank(demoAdmin);
        stock.mint(address(pool), stockInPool);
        address[] memory stocks = new address[](1);
        uint24[] memory fees = new uint24[](1);
        stocks[0] = address(stock);
        fees[0] = 500;
        MockV3Factory v3 = new MockV3Factory();
        v3.register(address(pool));
        UniswapV3SwapAdapter slip = new UniswapV3SwapAdapter(IERC20(address(usdc)), address(v3), stocks, fees);
        // Mainnet settings: 15 bps SIP fee, 26 h for stocks, 2 h for ETH, the SaveEZ keeper.
        guard = _newGuard(26 hours, 2 hours, address(0));
        router = new SipRouter(IERC20(address(usdc)), factory, slip, guard, treasury, 15, keeper, 1000);
        usdc.mint(alice, 1000 * U);
        vm.startPrank(alice);
        usdc.approve(address(router), type(uint256).max);
        router.setPlan(address(stock), uint96(1000 * U), 7 days, 100, 0, 52);
        vm.stopPrank();
    }

    // ------------------------------------------------------------------------------------------------
    // M-01 FIXED: a stranger can no longer trigger (and so cannot sandwich) someone's recurring buy.
    // ------------------------------------------------------------------------------------------------
    function test_M01_fixed_strangerCannotTrigger_keeperFillsHonestly() public {
        (MockCLPool pool, SipRouter router) = _poolRouter(1000 * S);
        uint256 net = 1000 * U - (1000 * U * 15) / 10_000;
        bool usdcIs0 = pool.token0() == address(usdc);
        uint256 honestOut = pool.quote(usdcIs0, net);

        Sandwicher bot = new Sandwicher(pool, router, address(usdc), address(stock));
        usdc.mint(address(bot), 20_000 * U);
        vm.expectRevert(SipRouter.NotExecutor.selector);
        bot.attack(alice, 20_000 * U);
        assertEq(usdc.balanceOf(alice), 1000 * U, "nothing was taken from the victim");

        // Positive control: in the same state the keeper's trigger fills at the honest pool price.
        vm.prank(keeper);
        uint256 got = router.executePlan(alice, address(stock));
        assertEq(got, honestOut, "honest fill, no front-run");
        assertEq(EmployeeVault(factory.vaultOf(alice)).idleOf(address(stock)), honestOut);
    }

    /// M-01b FIXED: same with a lagging oracle (pool 3% under a 25 h old NAV).
    function test_M01b_fixed_oracleLag_noAtomicSandwich() public {
        (MockCLPool pool, SipRouter router) = _poolRouter(1031 * S);
        vm.warp(block.timestamp + 25 hours); // NAV not updated since: still within the 26 h stock limit
        uint256 net = 1000 * U - (1000 * U * 15) / 10_000;
        uint256 honestOut = pool.quote(pool.token0() == address(usdc), net);

        Sandwicher bot = new Sandwicher(pool, router, address(usdc), address(stock));
        usdc.mint(address(bot), 20_000 * U);
        vm.expectRevert(SipRouter.NotExecutor.selector);
        bot.attack(alice, 20_000 * U);

        vm.prank(keeper);
        uint256 got = router.executePlan(alice, address(stock));
        assertEq(got, honestOut, "the user keeps the ~3% the pool gives over the oracle");
        assertGt(got, router.quoteAtOracle(address(stock), net));
    }

    // ------------------------------------------------------------------------------------------------
    // L-01 FIXED: the yield position token cannot leave through withdraw(); stopEarning pays the fee.
    // ------------------------------------------------------------------------------------------------
    function test_L01_fixed_sharesCannotBeWithdrawn_feePaidOnExit() public {
        VaultFactory feeFactory = _feeFactory();
        EmployeeVault vault = EmployeeVault(feeFactory.createVault(alice));
        usdc.mint(address(vault), 10_000 * U);
        vm.prank(alice);
        vault.earn(10_000 * U);
        vm.warp(block.timestamp + 365 days);
        usdc.mint(address(yieldVault), 400 * U); // 4% interest

        uint256 shares = yieldVault.balanceOf(address(vault));
        vm.prank(alice);
        vm.expectRevert(EmployeeVault.UseStopEarning.selector);
        vault.withdraw(address(yieldVault), shares, alice);

        vm.prank(alice);
        uint256 out = vault.stopEarning(type(uint256).max, alice);
        assertApproxEqAbs(usdc.balanceOf(treasury), 10 * U, 1, "0.1% of 10,000 for a year");
        assertApproxEqAbs(out, 10_390 * U, 2, "interest minus the fee");
        assertEq(vault.earnPrincipal(), 0);
    }

    // ------------------------------------------------------------------------------------------------
    // L-02 FIXED: a blacklisted fee recipient no longer blocks repay, stopEarning or recurring buys.
    // ------------------------------------------------------------------------------------------------
    function test_L02_fixed_blacklistedFeeRecipient_nothingBlocked() public {
        BlacklistUSDC busdc = new BlacklistUSDC();
        MarketParams memory p = MarketParams(
            address(busdc), address(stock), address(new FeedOracle(IAggregatorV3(address(feed)), address(stock), address(busdc))), IRM, LLTV
        );
        morpho.createMarket(p);
        MorphoLendingAdapter a = new MorphoLendingAdapter(morpho, p);
        MockYieldVault yv = new MockYieldVault(IERC20(address(busdc)));
        ERC4626YieldAdapter ya = new ERC4626YieldAdapter(yv);
        address[] memory tokens = new address[](1);
        address[] memory adapters = new address[](1);
        tokens[0] = address(stock);
        adapters[0] = address(a);
        VaultFactory f = new VaultFactory(tokens, adapters, address(ya), treasury, 10, 10);

        busdc.mint(lender, 100_000 * U);
        vm.startPrank(lender);
        busdc.approve(address(morpho), type(uint256).max);
        morpho.supply(p, 100_000 * U, 0, lender, "");
        vm.stopPrank();

        EmployeeVault vault = EmployeeVault(f.createVault(alice));
        vm.prank(demoAdmin);
        stock.mint(alice, 10 * S);
        busdc.mint(alice, 20_000 * U);
        vm.startPrank(alice);
        stock.approve(address(vault), type(uint256).max);
        busdc.approve(address(vault), type(uint256).max);
        vault.depositStock(address(stock), 10 * S);
        vault.borrow(address(stock), 10 * S, 1000 * U, alice);
        vault.earn(5000 * U);
        vm.stopPrank();
        vm.warp(block.timestamp + 30 days);
        busdc.mint(address(yv), 50 * U); // interest

        busdc.setBlacklisted(treasury, true);

        vm.startPrank(alice);
        vault.repay(address(stock), type(uint256).max);
        uint256 out = vault.stopEarning(type(uint256).max, alice);
        vm.stopPrank();
        assertEq(vault.debtOf(address(stock)), 0, "repaid through the app path");
        assertGt(out, 5000 * U, "earnings came back");
        assertGt(vault.unpaidFees(address(busdc)), 0, "fees kept aside for the recipient");

        SipRouter r = _blacklistRouter(busdc, f, tokens);
        vm.startPrank(alice);
        busdc.approve(address(r), type(uint256).max);
        r.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, 52);
        vm.stopPrank();
        vm.prank(keeper);
        assertGt(r.executePlan(alice, address(stock)), 0, "recurring buy runs");
        assertEq(r.unpaidFees(), (100 * U * 15) / 10_000);
    }

    // ------------------------------------------------------------------------------------------------
    // L-03 FIXED: editing a plan keeps its slot; no second buy right after the first.
    // ------------------------------------------------------------------------------------------------
    function test_L03_fixed_editKeepsSlot_noSecondBuy() public {
        SipRouter router = _newRouter(address(0), 0, keeper);
        usdc.mint(alice, 1000 * U);
        vm.startPrank(alice);
        usdc.approve(address(router), type(uint256).max);
        router.setPlan(address(stock), uint96(100 * U), 30 days, 100, 0, 12);
        vm.stopPrank();
        vm.prank(keeper);
        router.executePlan(alice, address(stock));
        uint256 slot = block.timestamp + 30 days;

        vm.warp(block.timestamp + 1 hours);
        vm.prank(alice);
        router.setPlan(address(stock), uint96(100 * U), 30 days, 200, 0, 12); // only the slippage changed
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(SipRouter.NotDueYet.selector, slot));
        router.executePlan(alice, address(stock));
        assertEq(usdc.balanceOf(alice), 900 * U, "one monthly buy");
    }

    // ------------------------------------------------------------------------------------------------
    // L-04 FIXED: missed schedule paydays are skipped, the next deposit is not swept into back pay.
    // ------------------------------------------------------------------------------------------------
    function test_L04_fixed_missedPaydaysSkipped_depositNotSwept() public {
        address[] memory emps = new address[](1);
        uint256[] memory amts = new uint256[](1);
        emps[0] = bob;
        amts[0] = 100 * U;
        vm.prank(employer);
        uint256 sid = payroll.createSchedule(emps, amts, 1 days, 0);
        uint256 t0 = block.timestamp;

        vm.warp(block.timestamp + 10 days);
        vm.prank(employer);
        payroll.deposit(1000 * U);

        vm.prank(bob);
        payroll.runSchedule(sid);
        for (uint256 i; i < 9; ++i) {
            vm.prank(bob);
            vm.expectRevert(abi.encodeWithSelector(Payroll.NotDueYet.selector, t0 + 11 days));
            payroll.runSchedule(sid);
        }
        assertEq(payroll.employerBalance(employer), 900 * U, "one payday, not ten");

        address[] memory e2 = new address[](1);
        uint256[] memory a2 = new uint256[](1);
        e2[0] = alice;
        a2[0] = 500 * U;
        vm.prank(employer);
        payroll.createRun(e2, a2); // the bonus run goes through
        assertEq(payroll.employerBalance(employer), 400 * U);
    }

    // ------------------------------------------------------------------------------------------------
    // L-05 FIXED: the emergency leg uses its own on-chain minimum; collateral is added.
    // ------------------------------------------------------------------------------------------------
    function test_L05_fixed_emergencyRule_ownMinimum_addsCollateral() public {
        EmployeeVault vault = _aliceWithLoan(300 * U);
        vm.startPrank(alice);
        payroll.setEmergencyRule(address(stock), 2000, 1.5e18, 100);
        payroll.setSipPlan(address(eth), 1000); // standing plan: 10% into WETH (18 decimals)
        vm.stopPrank();
        _setPrice(240e8);
        assertTrue(payroll.emergencyActive(alice));

        uint256 runId = _payday(5000 * U, 1);
        uint256 collBefore = vault.collateralOf(address(stock));
        uint256 ethMinOut = (MockSwapAdapter(address(swapAdapter)).quote(address(eth), 500 * U) * 99) / 100;
        uint256 bankBefore = usdc.balanceOf(aliceBank);
        vm.prank(alice);
        payroll.claim(runId, aliceBank, ethMinOut);

        assertGt(vault.collateralOf(address(stock)), collBefore, "emergency rule added collateral");
        assertEq(usdc.balanceOf(aliceBank) - bankBefore, 4000 * U, "80% paid in USDC, 20% to collateral");
    }

    // ------------------------------------------------------------------------------------------------ helpers
    function _blacklistRouter(BlacklistUSDC busdc, VaultFactory f, address[] memory tokens) internal returns (SipRouter) {
        MockSwapAdapter ms = new MockSwapAdapter(IERC20(address(busdc)), IPriceAdapter(address(priceAdapter)), demoAdmin);
        vm.prank(demoAdmin);
        stock.setMinter(address(ms), true);
        uint32[] memory ages = new uint32[](1);
        ages[0] = type(uint32).max;
        PriceGuard g =
            new PriceGuard(IPriceAdapter(address(priceAdapter)), IERC20Metadata(address(busdc)), tokens, ages, new uint24[](tokens.length), address(0));
        return new SipRouter(IERC20(address(busdc)), f, ms, g, treasury, 15, keeper, 1000);
    }

    function _feeFactory() internal returns (VaultFactory) {
        address[] memory tokens = new address[](1);
        address[] memory adapters = new address[](1);
        tokens[0] = address(stock);
        adapters[0] = address(adapter);
        return new VaultFactory(tokens, adapters, address(yieldAdapter), treasury, 10, 10);
    }
}
