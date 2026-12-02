// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {ChainlinkPriceAdapter} from "../src/adapters/ChainlinkPriceAdapter.sol";
import {IPriceAdapter} from "../src/interfaces/IAdapters.sol";
import {MockPriceFeed, MockUSDC} from "../src/mocks/Mocks.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {EmployeeVault} from "../src/EmployeeVault.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {SellRouter} from "../src/SellRouter.sol";
import {HookStockToken, ITransferHook, ReenteringSellAdapter} from "./mocks/SellMocks.sol";

/// @dev Calls `target` with `payload` from inside a token transfer hook, once, and records the revert.
contract Reenterer is ITransferHook {
    address public target;
    bytes public payload;
    bytes public lastRevert;
    bool public attempted;

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
        attempted = false;
    }

    function onTokenTransfer(address, address, uint256) external {
        if (target == address(0) || attempted) return;
        attempted = true;
        (bool ok, bytes memory ret) = target.call(payload);
        if (!ok) lastRevert = ret;
    }

    function fill(SellRouter router, uint256 id) external returns (uint256) {
        return router.fillOrder(id);
    }
}

/// @dev Re-entry attempts through a token with transfer hooks and through the exchange, during fills and sales.
/// The hook-token runs on its own factory (it must be a listed asset).
contract SellRouterReentrancyTest is Test {
    uint256 internal constant U = 1e6;
    MockUSDC internal usdc;
    HookStockToken internal token;
    MockPriceFeed internal feed;
    PriceGuard internal guard;
    VaultFactory internal factory;
    ReenteringSellAdapter internal desk;
    SellRouter internal router;
    Reenterer internal bot; // the keeper key, in the attacker's hands
    EmployeeVault internal vault;
    address internal alice = makeAddr("alice");

    bytes4 internal constant GUARD = bytes4(keccak256("ReentrancyGuardReentrantCall()"));

    function setUp() public {
        vm.warp(1_794_000_000);
        usdc = new MockUSDC();
        token = new HookStockToken();
        feed = new MockPriceFeed(100e8, address(this));
        address[] memory tokens = new address[](1);
        address[] memory feeds = new address[](1);
        uint32[] memory ages = new uint32[](1);
        tokens[0] = address(token);
        feeds[0] = address(feed);
        ages[0] = type(uint32).max;
        ChainlinkPriceAdapter pa = new ChainlinkPriceAdapter(tokens, feeds);
        guard = new PriceGuard(IPriceAdapter(address(pa)), IERC20Metadata(address(usdc)), tokens, ages, new uint24[](1), address(0));
        factory = new VaultFactory(tokens, new address[](1), address(0), address(0), 0, 0);
        desk = new ReenteringSellAdapter(IERC20(address(usdc)), IPriceAdapter(address(pa)));
        bot = new Reenterer();
        router = new SellRouter(IERC20(address(usdc)), factory, desk, guard, address(bot), 100);

        vault = EmployeeVault(factory.createVault(alice));
        token.mint(alice, 20e18);
        vm.startPrank(alice);
        token.approve(address(vault), 10e18);
        vault.depositStock(address(token), 10e18);
        vault.setSellRouter(address(router), true);
        vm.stopPrank();
    }

    function _place(SellRouter.Account src) internal returns (uint256 id) {
        vm.prank(alice);
        id = router.placeOrder(address(token), 2e18, 1e6, 0, 0, src, SellRouter.Account.Wallet);
    }

    /// The token hook fires while the vault hands the stock to the router; the keeper contract tries to fill the
    /// same order and another order from inside it. Both are refused by the guard; the outer fill sells once.
    function test_hookReentry_duringVaultFill_refused() public {
        uint256 a = _place(SellRouter.Account.Vault);
        uint256 b = _place(SellRouter.Account.Vault);
        token.setHook(address(bot));

        bot.arm(address(router), abi.encodeCall(SellRouter.fillOrder, (a)));
        bot.fill(router, a);
        assertTrue(bot.attempted());
        assertEq(bytes4(bot.lastRevert()), GUARD, "same order: refused by the guard");

        bot.arm(address(router), abi.encodeCall(SellRouter.fillOrder, (b)));
        // Fill b through a fresh order c so the hook tries b mid-fill.
        uint256 c = _place(SellRouter.Account.Vault);
        bot.fill(router, c);
        assertEq(bytes4(bot.lastRevert()), GUARD, "other order: refused by the guard");
        assertEq(uint8(router.getOrder(b).status), uint8(SellRouter.Status.Open), "b untouched");
        assertEq(vault.idleOf(address(token)), 6e18, "exactly two sales");
        assertEq(usdc.balanceOf(alice), 400 * U);
    }

    /// The hook fires while the router pulls a wallet order; it tries a market sell and a cancel.
    function test_hookReentry_duringWalletFill_refused() public {
        uint256 a = _place(SellRouter.Account.Wallet);
        vm.prank(alice);
        token.approve(address(router), 2e18);
        token.setHook(address(bot));
        bot.arm(
            address(router),
            abi.encodeCall(SellRouter.sell, (address(token), 1e18, 1000, 0, SellRouter.Account.Wallet, SellRouter.Account.Wallet))
        );
        bot.fill(router, a);
        assertEq(bytes4(bot.lastRevert()), GUARD);
        assertEq(token.balanceOf(alice), 8e18);
        assertEq(token.balanceOf(address(router)), 0);
    }

    /// The exchange itself calls back into the router (fill another order) and into the vault (take more stock).
    function test_exchangeReentry_refused() public {
        uint256 a = _place(SellRouter.Account.Vault);
        uint256 b = _place(SellRouter.Account.Vault);
        desk.arm(address(router), abi.encodeCall(SellRouter.fillOrder, (b)));
        bot.fill(router, a);
        assertTrue(desk.attempted());
        assertEq(bytes4(desk.lastRevert()), GUARD);
        assertEq(uint8(router.getOrder(b).status), uint8(SellRouter.Status.Open));

        desk.arm(address(vault), abi.encodeCall(EmployeeVault.releaseForSale, (address(token), 1e18)));
        bot.fill(router, b);
        assertEq(bytes4(desk.lastRevert()), EmployeeVault.NotSellRouter.selector, "the exchange is not a sell router");
        assertEq(vault.idleOf(address(token)), 6e18);
    }
}
