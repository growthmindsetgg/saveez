// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {EmployeeVault} from "../../src/EmployeeVault.sol";
import {VaultFactory} from "../../src/VaultFactory.sol";
import {SipRouter} from "../../src/SipRouter.sol";
import {GiftBox} from "../../src/GiftBox.sol";
import {Payroll} from "../../src/Payroll.sol";
import {PriceGuard} from "../../src/PriceGuard.sol";
import {SellRouter} from "../../src/SellRouter.sol";
import {TestnetUSDG, TestnetSwapVenue} from "../../src/mocks/TestnetMocks.sol";

/// @notice LOCAL ANVIL ONLY. Real transactions against a SaveEZ testnet stack that script/DeployRobinhoodTestnet.s.sol
/// broadcast to `anvil --chain-id 46630`. Driven by test/testnet/run-anvil-e2e.ps1:
///   phase 1: faucet, one-time buy, recurring plan (first buy by the keeper), borrow + repay, SellRouter market
///            sell from the vault, earn, gift, payroll
///            claim with a SIP share, and a sell through the test exchange;
///   phase 2 (after the runner moves anvil's clock one day): the keeper runs the second recurring buy and alice
///            stops earning with interest.
/// Uses anvil's public dev keys and refuses to run unless the deployment record was made by anvil account 0, so it
/// can never act on the real testnet deployment.
contract TestnetE2E is Script {
    // anvil's default dev accounts (mnemonic "test test ... junk"); public, local only.
    uint256 internal constant DEPLOYER_PK = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;
    uint256 internal constant KEEPER_PK = 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d;
    uint256 internal constant ALICE_PK = 0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a;
    uint256 internal constant BOB_PK = 0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6;
    uint256 internal constant EMPLOYER_PK = 0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a;
    uint256 internal constant U = 1e6;

    string internal json;

    function run() external {
        require(block.chainid == 46630, "anvil --chain-id 46630 only");
        json = vm.readFile(vm.envOr("TESTNET_DEPLOYMENTS_FILE", string("deployments/robinhood-testnet.anvil.json")));
        require(vm.parseJsonBool(json, ".testnet"), "not a testnet record");
        require(vm.parseJsonAddress(json, ".deployer") == vm.addr(DEPLOYER_PK), "not the local anvil deployment");
        uint256 phase = vm.envOr("TESTNET_E2E_PHASE", uint256(1));
        if (phase == 1) _phase1();
        else _phase2();
    }

    function _phase1() internal {
        TestnetUSDG usdg = TestnetUSDG(_a("usdg"));
        SipRouter router = SipRouter(_a("sipRouter"));
        VaultFactory factory = VaultFactory(_a("vaultFactory"));
        address alice = vm.addr(ALICE_PK);
        address bob = vm.addr(BOB_PK);
        address aapl = _a("tAAPL");
        address nvda = _a("tNVDA");

        // Faucet: 1,000 tUSDG each, then the daily limit.
        vm.broadcast(ALICE_PK);
        usdg.faucet();
        vm.broadcast(BOB_PK);
        usdg.faucet();
        vm.broadcast(EMPLOYER_PK);
        usdg.faucet();
        require(IERC20(address(usdg)).balanceOf(alice) == 1_000 * U, "faucet");
        require(usdg.nextFaucetAt(alice) > block.timestamp, "faucet limit");

        // One-time buy (free) and a 3-buy daily plan whose first buy the keeper runs now.
        vm.startBroadcast(ALICE_PK);
        IERC20(address(usdg)).approve(address(router), type(uint256).max);
        uint256 atOracle = router.quoteAtOracle(aapl, 300 * U);
        router.invest(aapl, 300 * U, (atOracle * 99) / 100);
        router.setPlan(nvda, uint96(50 * U), 1 days, 100, 0, 3);
        vm.stopBroadcast();
        vm.broadcast(KEEPER_PK);
        router.executePlan(alice, nvda);
        EmployeeVault vault = EmployeeVault(factory.vaultOf(alice));
        require(vault.idleOf(nvda) > 0, "keeper buy");
        console2.log("alice tAAPL in vault", vault.idleOf(aapl));
        console2.log("alice tNVDA in vault", vault.idleOf(nvda));

        // Borrow against tAAPL on the test Morpho market, then repay everything.
        uint256 idle = vault.idleOf(aapl);
        vm.startBroadcast(ALICE_PK);
        vault.borrow(aapl, idle, 40 * U, alice);
        IERC20(address(usdg)).approve(address(vault), type(uint256).max);
        vault.repay(aapl, type(uint256).max);
        vault.removeCollateral(aapl, idle);
        vm.stopBroadcast();
        require(vault.debtOf(aapl) == 0 && vault.idleOf(aapl) == idle, "borrow and repay");

        // SellRouter: market sell of half the tAAPL straight from the vault, proceeds to the wallet.
        SellRouter sellRouter = SellRouter(_a("sellRouter"));
        uint256 cashBefore = IERC20(address(usdg)).balanceOf(alice);
        vm.startBroadcast(ALICE_PK);
        vault.setSellRouter(address(sellRouter), true);
        sellRouter.sell(aapl, idle / 2, 100, 0, SellRouter.Account.Vault, SellRouter.Account.Wallet);
        vm.stopBroadcast();
        require(IERC20(address(usdg)).balanceOf(alice) > cashBefore && vault.idleOf(aapl) == idle - idle / 2, "sell router");

        // Earn: 200 tUSDG into the test interest vault (taken out in phase 2).
        vm.broadcast(ALICE_PK);
        vault.earn(200 * U);
        require(vault.earningBalance() >= 200 * U - 1, "earn");

        _giftAndSell(usdg, factory, alice, bob);
        _payroll(usdg, factory, alice);
        console2.log("E2E phase 1 passed");
    }

    function _giftAndSell(TestnetUSDG usdg, VaultFactory factory, address alice, address bob) internal {
        require(alice != bob, "two users");
        GiftBox giftBox = GiftBox(_a("giftBox"));
        TestnetSwapVenue venue = TestnetSwapVenue(_a("swapAdapter"));
        address spy = _a("tSPY");
        address[] memory assets = new address[](1);
        uint16[] memory weights = new uint16[](1);
        assets[0] = spy;
        weights[0] = 10_000;
        vm.startBroadcast(ALICE_PK);
        IERC20(address(usdg)).approve(address(giftBox), 50 * U);
        uint256 id =
            giftBox.create(bob, uint96(50 * U), uint40(block.timestamp + 7 days), GiftBox.Kind.Fixed, assets, weights);
        vm.stopBroadcast();
        vm.broadcast(BOB_PK);
        giftBox.open(id, 100, new address[](0), new uint16[](0));
        EmployeeVault bobVault = EmployeeVault(factory.vaultOf(bob));
        uint256 got = bobVault.idleOf(spy);
        require(got > 0, "gift");

        // Bob takes the gifted tSPY out and sells it to the test exchange.
        uint256 before = IERC20(address(usdg)).balanceOf(bob);
        uint256 quoted = venue.quoteSell(spy, got);
        vm.startBroadcast(BOB_PK);
        bobVault.withdraw(spy, got, bob);
        IERC20(spy).approve(address(venue), got);
        venue.swapExactStockForUsdc(spy, got, (quoted * 99) / 100, bob);
        vm.stopBroadcast();
        uint256 cashOut = IERC20(address(usdg)).balanceOf(bob) - before;
        require(cashOut >= (quoted * 99) / 100 && IERC20(spy).balanceOf(bob) == 0, "sell");
        console2.log("bob sold gifted tSPY for tUSDG (6 decimals)", cashOut);
    }

    function _payroll(TestnetUSDG usdg, VaultFactory factory, address alice) internal {
        Payroll payroll = Payroll(_a("payroll"));
        PriceGuard guard = PriceGuard(_a("priceGuard"));
        address tsla = _a("tTSLA");
        address[] memory employees = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        employees[0] = alice;
        amounts[0] = 500 * U;
        vm.startBroadcast(EMPLOYER_PK);
        IERC20(address(usdg)).approve(address(payroll), 500 * U);
        uint256 runId = payroll.depositAndCreateRun(500 * U, employees, amounts);
        vm.stopBroadcast();
        uint256 sipNet = 100 * U - (100 * U * payroll.sipFeeBps()) / 10_000;
        uint256 minOut = guard.minOut(tsla, sipNet, 50);
        uint256 before = IERC20(address(usdg)).balanceOf(alice);
        vm.broadcast(ALICE_PK);
        payroll.claimWithSip(runId, alice, tsla, 2000, minOut);
        require(IERC20(address(usdg)).balanceOf(alice) - before == 400 * U, "payroll paid out");
        require(EmployeeVault(factory.vaultOf(alice)).idleOf(tsla) >= minOut, "payday SIP share");
    }

    function _phase2() internal {
        SipRouter router = SipRouter(_a("sipRouter"));
        VaultFactory factory = VaultFactory(_a("vaultFactory"));
        IERC20 usdg = IERC20(_a("usdg"));
        address alice = vm.addr(ALICE_PK);
        address nvda = _a("tNVDA");
        EmployeeVault vault = EmployeeVault(factory.vaultOf(alice));
        uint256 before = vault.idleOf(nvda);
        require(router.planView(alice, nvda).due, "second buy due after one day");
        vm.broadcast(KEEPER_PK);
        router.executePlan(alice, nvda);
        (,,,,, uint16 left, uint32 runs,) = router.planOf(alice, nvda);
        require(runs == 2 && left == 1 && vault.idleOf(nvda) > before, "second recurring buy");

        uint256 cashBefore = usdg.balanceOf(alice);
        vm.broadcast(ALICE_PK);
        vault.stopEarning(type(uint256).max, alice);
        uint256 back = usdg.balanceOf(alice) - cashBefore;
        require(back > 200 * U, "interest earned");
        console2.log("alice got back from earn (6 decimals)", back);
        console2.log("E2E phase 2 passed");
    }

    function _a(string memory key) internal view returns (address) {
        return vm.parseJsonAddress(json, string.concat(".", key));
    }
}
