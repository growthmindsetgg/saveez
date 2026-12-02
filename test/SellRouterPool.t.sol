// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {ChainlinkPriceAdapter} from "../src/adapters/ChainlinkPriceAdapter.sol";
import {UniswapV3SwapAdapter} from "../src/adapters/UniswapV3SwapAdapter.sol";
import {IPriceAdapter} from "../src/interfaces/IAdapters.sol";
import {MockPriceFeed, MockStockToken, MockUSDC} from "../src/mocks/Mocks.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {EmployeeVault} from "../src/EmployeeVault.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {SellRouter} from "../src/SellRouter.sol";
import {MockCLPool, MockV3Factory} from "./audit/AuditFixes.t.sol";

/// @dev Front-runs a victim's sale: dumps stock into the pool, fills the victim's order, buys the stock back,
/// all in one transaction. Used once as the (compromised) keeper and once as a stranger.
contract SellSandwicher {
    MockCLPool internal immutable pool;
    address internal immutable stock;
    address internal immutable usdc;

    constructor(MockCLPool pool_, address stock_, address usdc_) {
        pool = pool_;
        stock = stock_;
        usdc = usdc_;
    }

    function attack(SellRouter router, uint256 id, uint256 dump) external returns (uint256 victimOut) {
        bool stockIs0 = pool.token0() == stock;
        if (dump > 0) pool.swap(address(this), stockIs0, int256(dump), 0, "");
        victimOut = router.fillOrder(id);
        uint256 cash = IERC20(usdc).balanceOf(address(this));
        if (cash > 0) pool.swap(address(this), !stockIs0, int256(cash), 0, "");
    }

    function uniswapV3SwapCallback(int256 a0, int256 a1, bytes calldata) external {
        require(msg.sender == address(pool), "pool only");
        if (a0 > 0) IERC20(pool.token0()).transfer(msg.sender, uint256(a0));
        if (a1 > 0) IERC20(pool.token1()).transfer(msg.sender, uint256(a1));
    }
}

/// @dev SellRouter with the REAL UniswapV3SwapAdapter over a constant-product pool with the Uniswap v3 swap and
/// callback interface. Market sell and limit fills through the real adapter, and the sandwich bound: a leaked
/// keeper key that pushes the pool before filling gets a revert, or the victim still gets at least the oracle
/// value minus the pool fee minus the keeper cap. A stranger cannot fill at all.
contract SellRouterPoolTest is Test {
    uint256 internal constant U = 1e6;
    uint24 internal constant FEE = 500;
    uint16 internal constant CAP = 100;

    MockUSDC internal usdc;
    MockStockToken internal stock;
    MockPriceFeed internal feed;
    MockCLPool internal pool;
    UniswapV3SwapAdapter internal adapter;
    PriceGuard internal guard;
    VaultFactory internal factory;
    SellSandwicher internal keeperBot;
    SellSandwicher internal strangerBot;
    SellRouter internal router;
    EmployeeVault internal vault;
    address internal alice = makeAddr("alice");

    function setUp() public {
        vm.warp(1_794_000_000);
        usdc = new MockUSDC();
        stock = new MockStockToken("Stock", "STK", 18, address(this));
        feed = new MockPriceFeed(100e8, address(this)); // 100 USD
        MockV3Factory v3 = new MockV3Factory();
        pool = new MockCLPool(address(usdc), address(stock));
        usdc.mint(address(pool), 1_000_000 * U);
        stock.mint(address(pool), 10_000e18); // pool price 100, same as the oracle
        v3.register(address(pool));

        address[] memory tokens = new address[](1);
        address[] memory feeds = new address[](1);
        uint32[] memory ages = new uint32[](1);
        uint24[] memory fees = new uint24[](1);
        tokens[0] = address(stock);
        feeds[0] = address(feed);
        ages[0] = 26 hours;
        fees[0] = FEE;
        ChainlinkPriceAdapter pa = new ChainlinkPriceAdapter(tokens, feeds);
        guard = new PriceGuard(IPriceAdapter(address(pa)), IERC20Metadata(address(usdc)), tokens, ages, fees, address(0));
        adapter = new UniswapV3SwapAdapter(IERC20(address(usdc)), address(v3), tokens, fees);
        factory = new VaultFactory(tokens, new address[](1), address(0), address(0), 0, 0);
        keeperBot = new SellSandwicher(pool, address(stock), address(usdc));
        strangerBot = new SellSandwicher(pool, address(stock), address(usdc));
        router = new SellRouter(IERC20(address(usdc)), factory, adapter, guard, address(keeperBot), CAP);

        vault = EmployeeVault(factory.createVault(alice));
        stock.mint(alice, 100e18);
        vm.startPrank(alice);
        stock.approve(address(vault), 100e18);
        vault.depositStock(address(stock), 100e18);
        vault.setSellRouter(address(router), true);
        vm.stopPrank();
        stock.mint(address(keeperBot), 5000e18);
        stock.mint(address(strangerBot), 5000e18);
    }

    function test_pool_marketSell_throughRealAdapter() public {
        uint256 expected = pool.quote(pool.token0() == address(stock), 10e18);
        vm.prank(alice);
        uint256 out = router.sell(address(stock), 10e18, 50, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        assertEq(out, expected);
        assertEq(usdc.balanceOf(alice), expected);
        assertEq(stock.balanceOf(address(adapter)), 0);
        assertEq(usdc.balanceOf(address(adapter)), 0);
        assertEq(stock.balanceOf(address(router)), 0);
    }

    function test_pool_limitOrder_filledByKeeper() public {
        vm.prank(alice);
        uint256 id = router.placeOrder(address(stock), 10e18, 95e6, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Vault);
        vm.prank(address(keeperBot));
        uint256 out = router.fillOrder(id);
        assertGe(out, 950 * U);
        assertEq(usdc.balanceOf(address(vault)), out);
        assertEq(vault.idleOf(address(stock)), 90e18);
    }

    /// The keeper key is leaked. With a near-zero limit and a 10% order, each push size either reverts on the
    /// adapter's minimum or leaves the victim at least the keeper floor (oracle - pool fee - 1%).
    function test_pool_sandwichByLeakedKeeper_bounded() public {
        vm.prank(alice);
        uint256 id = router.placeOrder(address(stock), 10e18, 1, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        uint256 floor = guard.minUsdcOut(address(stock), 10e18, CAP);
        assertEq(router.minUsdcOutFor(id, address(keeperBot)), floor);
        uint256[7] memory dumps = [uint256(0), 1e18, 5e18, 20e18, 100e18, 1000e18, 5000e18];
        uint256 reverted;
        for (uint256 i; i < dumps.length; ++i) {
            uint256 snap = vm.snapshotState();
            try keeperBot.attack(router, id, dumps[i]) returns (uint256 victimOut) {
                assertGe(victimOut, floor, "victim gets at least the capped floor");
                assertGe(usdc.balanceOf(alice), floor);
            } catch (bytes memory reason) {
                assertEq(bytes4(reason), UniswapV3SwapAdapter.SlippageExceeded.selector, "refused on price");
                reverted++;
            }
            vm.revertToState(snap);
        }
        assertGe(reverted, 3, "large pushes are refused");
    }

    function test_pool_sandwichByStranger_refused() public {
        vm.prank(alice);
        uint256 id = router.placeOrder(address(stock), 10e18, 1, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        uint256[4] memory dumps = [uint256(1e18), 20e18, 1000e18, 5000e18];
        for (uint256 i; i < dumps.length; ++i) {
            vm.expectRevert(SellRouter.NotExecutor.selector);
            strangerBot.attack(router, id, dumps[i]);
        }
        assertEq(uint8(router.getOrder(id).status), uint8(SellRouter.Status.Open));
    }

    /// Weekend: the feed is older than 26 hours. Every sale waits, while withdraw and cancel still work.
    function test_pool_weekendFeed_salesWait_exitsWork() public {
        vm.prank(alice);
        uint256 id = router.placeOrder(address(stock), 10e18, 1, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        vm.warp(block.timestamp + 50 hours);
        vm.prank(address(keeperBot));
        vm.expectRevert();
        router.fillOrder(id);
        vm.prank(alice);
        vm.expectRevert();
        router.sell(address(stock), 1e18, 1000, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        vm.startPrank(alice);
        router.cancelOrder(id);
        vault.withdraw(address(stock), 100e18, alice);
        vm.stopPrank();
        assertEq(stock.balanceOf(alice), 100e18);
    }
}
