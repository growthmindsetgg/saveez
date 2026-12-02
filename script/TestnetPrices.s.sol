// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {TestnetPriceFeed} from "../src/mocks/TestnetMocks.sol";

/// @notice Price bot for the SaveEZ TEST stack on Robinhood Chain TESTNET (chain 46630). TEST PRICES, NO VALUE.
/// Run by the keeper wallet (an updater on every test feed) or the deployer (the feeds' owner).
///
/// For every asset in deployments/robinhood-testnet.json (or TESTNET_DEPLOYMENTS_FILE) it does ONE of:
///   - TESTNET_SET_SYMBOL=AAPL (or tAAPL) and TESTNET_SET_PRICE_CENTS=35912: set that one asset to 359.12 test dollars;
///   - TESTNET_NUDGE_BPS=150: move every price by a random amount between -1.5% and +1.5% (at most 20%);
///   - nothing set: poke every feed (same price, new update time), like a Chainlink heartbeat.
/// TESTNET_ALWAYS_FRESH=false switches the feeds to "real timestamps" (they go stale after 26 hours without a
/// poke, like a closed market); TESTNET_ALWAYS_FRESH=true switches back (the default after deployment).
///
/// Signer: TESTNET_PRICE_BOT_PRIVATE_KEY if set, otherwise the forge signer (--account NAME --sender ADDRESS).
/// Example (PowerShell): forge script script/TestnetPrices.s.sol --rpc-url https://rpc.testnet.chain.robinhood.com --broadcast
contract TestnetPrices is Script {
    uint256 public constant TESTNET_CHAIN_ID = 46630;
    uint256 public constant MAX_NUDGE_BPS = 2_000;

    function run() external {
        require(block.chainid == TESTNET_CHAIN_ID, "SaveEZ price bot: Robinhood Chain TESTNET (46630) only");
        string memory path = vm.envOr("TESTNET_DEPLOYMENTS_FILE", string("deployments/robinhood-testnet.json"));
        string memory json = vm.readFile(path);
        require(vm.parseJsonBool(json, ".testnet"), "not a testnet deployment record");
        require(vm.parseJsonUint(json, ".chainId") == TESTNET_CHAIN_ID, "deployment record is not for chain 46630");
        string[] memory symbols = vm.parseJsonStringArray(json, ".assetSymbols");

        string memory setSymbol = vm.envOr("TESTNET_SET_SYMBOL", string(""));
        uint256 setCents = vm.envOr("TESTNET_SET_PRICE_CENTS", uint256(0));
        uint256 nudgeBps = vm.envOr("TESTNET_NUDGE_BPS", uint256(0));
        string memory fresh = vm.envOr("TESTNET_ALWAYS_FRESH", string(""));
        require(nudgeBps <= MAX_NUDGE_BPS, "TESTNET_NUDGE_BPS above 2000 (20%)");
        bool setOne = bytes(setSymbol).length != 0;
        require(!setOne || setCents > 0, "Set TESTNET_SET_PRICE_CENTS (for example 35912 for 359.12)");

        uint256 pk = vm.envOr("TESTNET_PRICE_BOT_PRIVATE_KEY", uint256(0));
        if (pk != 0) vm.startBroadcast(pk);
        else vm.startBroadcast();

        bool found;
        for (uint256 i; i < symbols.length; ++i) {
            TestnetPriceFeed feed = TestnetPriceFeed(vm.parseJsonAddress(json, string.concat(".", symbols[i], "Feed")));
            require(feed.IS_TEST_FEED(), "not a SaveEZ test feed");
            if (bytes(fresh).length != 0) feed.setAlwaysFresh(keccak256(bytes(fresh)) == keccak256("true"));

            if (setOne) {
                bytes32 h = keccak256(bytes(setSymbol));
                // Record symbols are the test tickers (tAAPL); the real ticker (AAPL) works too.
                if (keccak256(bytes(symbols[i])) != h && keccak256(bytes(string.concat("t", setSymbol))) != keccak256(bytes(symbols[i]))) {
                    continue;
                }
                found = true;
                int256 price = int256(setCents * 1e6); // cents to 8 decimals
                feed.setPrice(price);
                console2.log(symbols[i], "set to (8 decimals)", uint256(price));
            } else if (nudgeBps != 0) {
                int256 old = feed.latestAnswer();
                uint256 r = uint256(keccak256(abi.encode(block.timestamp, block.prevrandao, block.number, i)));
                int256 moveBps = int256(r % (2 * nudgeBps + 1)) - int256(nudgeBps);
                int256 price = old + (old * moveBps) / 10_000;
                if (price <= 0) price = old;
                feed.setPrice(price);
                console2.log(symbols[i], "nudged to (8 decimals)", uint256(price));
            } else {
                feed.poke();
                console2.log(symbols[i], "poked at (8 decimals)", uint256(feed.latestAnswer()));
            }
        }
        vm.stopBroadcast();
        require(!setOne || found, "TESTNET_SET_SYMBOL is not a test asset");
        console2.log("TEST PRICES, NO VALUE. Done on chain 46630.");
    }
}
