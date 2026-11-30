// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {BaseTest} from "./Base.t.sol";
import {EmployeeVault} from "../src/EmployeeVault.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {SipRouter} from "../src/SipRouter.sol";
import {Payroll} from "../src/Payroll.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {MorphoLendingAdapter} from "../src/adapters/MorphoLendingAdapter.sol";
import {ERC4626YieldAdapter} from "../src/adapters/ERC4626YieldAdapter.sol";
import {FeedOracle, IAggregatorV3} from "../src/adapters/ChainlinkPriceAdapter.sol";
import {IPriceAdapter} from "../src/interfaces/IAdapters.sol";
import {MarketParams} from "../src/interfaces/IMorpho.sol";
import {MockSwapAdapter, MockYieldVault} from "../src/mocks/Mocks.sol";
import {BlacklistUSDC, FalseReturnUSDC} from "./mocks/TestFeeds.sol";

/// Audit L-02: a fee transfer that fails (USDC blacklists the fee wallet, or a token returns false) never
/// blocks the person's action. The fee is kept aside as `unpaidFees` and only the fixed fee recipient can
/// collect it, only to itself, with claimFees(). Fee amounts are unchanged.
contract FeeAccrualTest is BaseTest {
    address internal treasury = makeAddr("treasury");
    BlacklistUSDC internal busdc;
    MarketParams internal bp;
    MorphoLendingAdapter internal ba;
    MockYieldVault internal byv;
    VaultFactory internal bf;
    MockSwapAdapter internal bswap;
    SipRouter internal br;
    Payroll internal bpay;
    address internal keeper = makeAddr("keeper");

    function setUp() public override {
        super.setUp();
        busdc = new BlacklistUSDC();
        bp = MarketParams(
            address(busdc),
            address(stock),
            address(new FeedOracle(IAggregatorV3(address(feed)), address(stock), address(busdc))),
            IRM,
            LLTV
        );
        morpho.createMarket(bp);
        ba = new MorphoLendingAdapter(morpho, bp);
        byv = new MockYieldVault(IERC20(address(busdc)));
        address[] memory tokens = new address[](1);
        address[] memory adapters = new address[](1);
        tokens[0] = address(stock);
        adapters[0] = address(ba);
        bf = new VaultFactory(tokens, adapters, address(new ERC4626YieldAdapter(byv)), treasury, 10, 10);
        bswap = new MockSwapAdapter(IERC20(address(busdc)), IPriceAdapter(address(priceAdapter)), demoAdmin);
        vm.prank(demoAdmin);
        stock.setMinter(address(bswap), true);
        uint32[] memory ages = new uint32[](1);
        ages[0] = type(uint32).max;
        PriceGuard g = new PriceGuard(
            IPriceAdapter(address(priceAdapter)), IERC20Metadata(address(busdc)), tokens, ages, new uint24[](tokens.length), address(0)
        );
        br = new SipRouter(IERC20(address(busdc)), bf, bswap, g, treasury, 15, keeper, 1000);
        bpay = new Payroll(IERC20(address(busdc)), bf, bswap, treasury, 15, 1 days, g);

        busdc.mint(lender, 100_000 * U);
        vm.startPrank(lender);
        busdc.approve(address(morpho), type(uint256).max);
        morpho.supply(bp, 100_000 * U, 0, lender, "");
        vm.stopPrank();
    }

    // ------------------------------------------------------------------ SipRouter

    function test_router_blacklistedRecipient_buyRuns_feeAccrues_claimLater() public {
        busdc.mint(alice, 1000 * U);
        vm.startPrank(alice);
        busdc.approve(address(br), type(uint256).max);
        br.setPlan(address(stock), uint96(100 * U), 7 days, 100, 0, 10);
        vm.stopPrank();
        busdc.setBlacklisted(treasury, true);

        vm.prank(keeper);
        uint256 out = br.executePlan(alice, address(stock));
        uint256 fee = (100 * U * 15) / 10_000;
        assertGt(out, 0, "the buy ran");
        assertEq(br.unpaidFees(), fee, "fee kept aside");
        assertEq(busdc.balanceOf(address(br)), fee, "backed by USDC held in the router");
        assertEq(busdc.balanceOf(alice), 900 * U, "the fee amount is unchanged");

        // Nobody else can take it, and it cannot leave while the recipient is blacklisted.
        vm.prank(attacker);
        vm.expectRevert(SipRouter.NotFeeRecipient.selector);
        br.claimFees();
        vm.prank(treasury);
        vm.expectRevert(bytes("blacklisted"));
        br.claimFees();

        busdc.setBlacklisted(treasury, false);
        vm.prank(treasury);
        assertEq(br.claimFees(), fee);
        assertEq(busdc.balanceOf(treasury), fee);
        assertEq(br.unpaidFees(), 0);
        vm.prank(treasury);
        vm.expectRevert(SipRouter.ZeroAmount.selector);
        br.claimFees();

        // Back to normal: the next fee is pushed straight away.
        vm.warp(block.timestamp + 7 days);
        vm.prank(keeper);
        br.executePlan(alice, address(stock));
        assertEq(busdc.balanceOf(treasury), 2 * fee);
        assertEq(br.unpaidFees(), 0);
    }

    function test_router_falseReturningToken_feeAccrues() public {
        FalseReturnUSDC fusdc = new FalseReturnUSDC();
        address[] memory tokens = new address[](1);
        address[] memory adapters = new address[](1);
        tokens[0] = address(stock);
        VaultFactory f = new VaultFactory(tokens, adapters, address(0), address(0), 0, 0);
        MockSwapAdapter s = new MockSwapAdapter(IERC20(address(fusdc)), IPriceAdapter(address(priceAdapter)), demoAdmin);
        vm.prank(demoAdmin);
        stock.setMinter(address(s), true);
        uint32[] memory ages = new uint32[](1);
        ages[0] = type(uint32).max;
        PriceGuard g =
            new PriceGuard(IPriceAdapter(address(priceAdapter)), IERC20Metadata(address(fusdc)), tokens, ages, new uint24[](tokens.length), address(0));
        SipRouter r = new SipRouter(IERC20(address(fusdc)), f, s, g, treasury, 20, keeper, 1000);
        fusdc.setRefused(treasury, true);
        fusdc.mint(alice, 1000 * U);
        vm.startPrank(alice);
        fusdc.approve(address(r), type(uint256).max);
        r.setPlan(address(stock), uint96(1000 * U), 7 days, 100, 0, 1);
        vm.stopPrank();
        vm.prank(keeper);
        r.executePlan(alice, address(stock));
        assertEq(r.unpaidFees(), 2 * U, "20 bps of 1,000 USDC kept aside");
        assertEq(fusdc.balanceOf(treasury), 0);
    }

    // ------------------------------------------------------------------ Payroll

    function test_payroll_blacklistedRecipient_recurringSipStillBuys() public {
        busdc.mint(employer, 10_000 * U);
        address[] memory emps = new address[](1);
        uint256[] memory amts = new uint256[](1);
        emps[0] = alice;
        amts[0] = 1000 * U;
        vm.startPrank(employer);
        busdc.approve(address(bpay), type(uint256).max);
        uint256 runId = bpay.depositAndCreateRun(1000 * U, emps, amts);
        vm.stopPrank();
        vm.prank(alice);
        bpay.setSipPlan(address(stock), 2000); // 20% every payday
        busdc.setBlacklisted(treasury, true);

        vm.prank(alice);
        bpay.claim(runId, aliceBank, 0);
        uint256 fee = (200 * U * 15) / 10_000;
        assertGt(EmployeeVault(bf.vaultOf(alice)).idleOf(address(stock)), 0, "the SIP line was bought, not skipped");
        assertEq(busdc.balanceOf(aliceBank), 800 * U, "salary paid out in full minus the SIP share");
        assertEq(bpay.unpaidFees(), fee);
        assertEq(bpay.investedOf(alice, address(stock)), 200 * U);

        vm.prank(employer);
        vm.expectRevert(Payroll.NotFeeRecipient.selector);
        bpay.claimFees();
        busdc.setBlacklisted(treasury, false);
        vm.prank(treasury);
        bpay.claimFees();
        assertEq(busdc.balanceOf(treasury), fee);
        assertEq(busdc.balanceOf(address(bpay)), 0, "nothing else was touched");
    }

    // ------------------------------------------------------------------ EmployeeVault

    function _aliceVaultWithLoanAndEarn() internal returns (EmployeeVault vault) {
        vault = EmployeeVault(bf.createVault(alice));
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
        vm.warp(block.timestamp + 365 days);
        busdc.mint(address(byv), 200 * U); // interest
    }

    function test_vault_blacklistedRecipient_repayAndStopEarningStillWork() public {
        EmployeeVault vault = _aliceVaultWithLoanAndEarn();
        busdc.setBlacklisted(treasury, true);

        uint256 borrowFee = vault.borrowFeeOf(address(stock));
        assertGt(borrowFee, 0);
        vm.startPrank(alice);
        vault.repay(address(stock), type(uint256).max);
        assertEq(vault.debtOf(address(stock)), 0, "loan closed");
        assertEq(vault.unpaidFees(address(busdc)), borrowFee, "borrow fee kept aside in the vault");

        uint256 before = busdc.balanceOf(alice);
        uint256 out = vault.stopEarning(type(uint256).max, alice);
        vm.stopPrank();
        assertGt(out, 5000 * U, "principal and interest minus the fee came back");
        assertEq(busdc.balanceOf(alice) - before, out);
        uint256 earnFee = vault.unpaidFees(address(busdc)) - borrowFee;
        assertApproxEqAbs(earnFee, 5 * U, 1, "0.1% of 5,000 for a year, only out of interest");
        assertEq(busdc.balanceOf(address(vault)), borrowFee + earnFee, "only the reserved fees remain");
        assertEq(vault.idleOf(address(busdc)), 0, "none of it counts as the owner's");
    }

    function test_vault_reservedFees_cannotBeWithdrawnOrEarned_onlyClaimedByRecipient() public {
        EmployeeVault vault = _aliceVaultWithLoanAndEarn();
        busdc.setBlacklisted(treasury, true);
        vm.prank(alice);
        vault.repay(address(stock), type(uint256).max);
        uint256 reserved = vault.unpaidFees(address(busdc));
        assertGt(reserved, 0);

        // Owner's own USDC next to the reserved fees.
        busdc.mint(address(vault), 50 * U);
        assertEq(vault.idleOf(address(busdc)), 50 * U);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(EmployeeVault.ExceedsFreeBalance.selector, 50 * U));
        vault.withdraw(address(busdc), 50 * U + 1, alice);
        vault.withdraw(address(busdc), 50 * U, alice); // the free part is fine
        // earn() uses only free USDC and pulls the rest from the wallet: the reserve stays.
        uint256 walletBefore = busdc.balanceOf(alice);
        vault.earn(10 * U);
        assertEq(walletBefore - busdc.balanceOf(alice), 10 * U, "pulled from the wallet, not from the reserve");
        vm.stopPrank();
        assertEq(busdc.balanceOf(address(vault)), reserved);

        vm.prank(alice);
        vm.expectRevert(EmployeeVault.NotFeeRecipient.selector);
        vault.claimFees(address(busdc));

        busdc.setBlacklisted(treasury, false);
        vm.prank(treasury);
        assertEq(vault.claimFees(address(busdc)), reserved);
        assertEq(busdc.balanceOf(treasury), reserved);
        assertEq(vault.unpaidFees(address(busdc)), 0);
        vm.prank(treasury);
        vm.expectRevert(EmployeeVault.ZeroAmount.selector);
        vault.claimFees(address(busdc));
    }

    function test_vault_feesPushedNormally_whenRecipientIsFine() public {
        EmployeeVault vault = _aliceVaultWithLoanAndEarn();
        uint256 borrowFee = vault.borrowFeeOf(address(stock));
        vm.startPrank(alice);
        vault.repay(address(stock), type(uint256).max);
        vault.stopEarning(type(uint256).max, alice);
        vm.stopPrank();
        assertEq(vault.unpaidFees(address(busdc)), 0);
        assertApproxEqAbs(busdc.balanceOf(treasury), borrowFee + 5 * U, 1);
    }
}
