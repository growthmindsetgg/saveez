// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IMorpho, MarketParams} from "../src/interfaces/IMorpho.sol";
import {IPriceAdapter, ISellAdapter} from "../src/interfaces/IAdapters.sol";
import {MorphoLendingAdapter} from "../src/adapters/MorphoLendingAdapter.sol";
import {ChainlinkPriceAdapter, FeedOracle, IAggregatorV3} from "../src/adapters/ChainlinkPriceAdapter.sol";
import {ERC4626YieldAdapter} from "../src/adapters/ERC4626YieldAdapter.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {Payroll} from "../src/Payroll.sol";
import {SipRouter} from "../src/SipRouter.sol";
import {GiftBox} from "../src/GiftBox.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {SellRouter} from "../src/SellRouter.sol";
import {
    TestnetUSDG,
    TestnetStockToken,
    TestnetPriceFeed,
    TestnetSwapVenue,
    TestnetYieldVault
} from "../src/mocks/TestnetMocks.sol";

/// @notice Deploys a complete SaveEZ TEST stack to Robinhood Chain TESTNET (chain 46630). TEST MONEY, NO VALUE.
///
/// The testnet has a few Robinhood test stock tokens but no Chainlink feeds, no Uniswap v3, no Morpho and no
/// official USDG (docs/ROBINHOOD-CHAIN.md, Testnet). So this script brings its own, all clearly labelled as test:
///   - "SaveEZ Test USDG" (tUSDG, 6 decimals) with a public faucet (1,000 tUSDG per address per day) and no
///     other mint power after the one supply minted to the deployer here;
///   - 10 test stock tokens (tNVDA, tSPY, ..., 18 decimals) mirroring real SaveEZ vault assets, each with a
///     Chainlink-style test feed seeded with the real mainnet feed price (read 30 Nov 2026) that the deployer and
///     the keeper wallet can move (script/TestnetPrices.s.sol);
///   - a test exchange that buys AND sells at the feed price minus the real asset's mainnet pool fee, seeded with
///     inventory (PriceGuard gets the same fee as its "pool fee", like mainnet);
///   - Morpho Blue and AdaptiveCurveIrm from the real bytecode in test/fixtures (see _deployMorpho), with markets
///     for the five assets that are borrowable on mainnet (same LLTVs), priced from the test feeds and seeded
///     with tUSDG;
///   - a test ERC-4626 tUSDG vault paying a fixed 4% a year out of a reserve, for "earn".
/// On top of that, the REAL SaveEZ contracts, unchanged and configured like mainnet: ChainlinkPriceAdapter,
/// PriceGuard (26 h price age, pool fees, oraclePaused flag), VaultFactory + EmployeeVault, Payroll, SipRouter v2
/// (keeper from TESTNET_KEEPER_ADDRESS, keeperMaxSlippageBps), SellRouter (market sells and limit orders through
/// the test exchange, same keeper and cap), GiftBox, MorphoLendingAdapter, ERC4626YieldAdapter.
/// Same fee caps as mainnet (each fee at most 20 bps).
///
/// Refuses any chain but 46630, so it can never run on mainnet. Signer: TESTNET_DEPLOYER_PRIVATE_KEY (a throwaway
/// testnet key). A broadcast writes deployments/robinhood-testnet.json (or TESTNET_DEPLOYMENTS_FILE), a dry run
/// deployments/robinhood-testnet.dryrun.json (or TESTNET_DRYRUN_FILE). Same keys as web/lib/deployments/robinhood.json plus "testnet": true
/// and the faucet keys. Steps: docs/TESTNET.md.
contract DeployRobinhoodTestnet is Script {
    uint256 public constant TESTNET_CHAIN_ID = 46630;
    string internal constant WRONG_CHAIN = "SaveEZ testnet deploy: Robinhood Chain TESTNET (46630) only";

    /// Same caps and limits as script/DeployRobinhood.s.sol (mainnet).
    uint256 public constant MAX_FEE_BPS = 20;
    uint32 public constant DEFAULT_MAX_PRICE_AGE = 26 hours;
    uint32 public constant MIN_PRICE_AGE = 10 minutes;
    uint32 public constant MAX_PRICE_AGE = 26 hours;
    uint16 public constant DEFAULT_KEEPER_MAX_SLIPPAGE_BPS = 100;
    uint16 public constant MIN_KEEPER_MAX_SLIPPAGE_BPS = 25;
    uint16 public constant MAX_KEEPER_MAX_SLIPPAGE_BPS = 300;
    uint32 public constant MIN_SCHEDULE_INTERVAL = 1 days;

    /// Test money minted once to the deployer, and how it is split.
    uint256 public constant INITIAL_USDG_SUPPLY = 20_000_000e6;
    uint256 public constant MARKET_LIQUIDITY = 1_000_000e6; // per lending market (5 markets)
    uint256 public constant VENUE_USDG = 5_000_000e6; // pays sellers
    uint256 public constant VENUE_STOCK = 50_000e18; // per asset, sold to buyers
    uint256 public constant YIELD_RESERVE = 100_000e6; // pays the test vault's interest
    uint256 public constant YIELD_APR_BPS = 400; // 4% a year

    /// Present at the same address as on mainnet (docs/ROBINHOOD-CHAIN.md, Testnet). Informational only.
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal constant MULTICALL3 = 0xcA11bde05977b3631167028862bE2a173976CA11;

    /// The Morpho Blue bytecode in test/fixtures was copied from Base (chain 8453), where Morpho lives here.
    address internal constant FIXTURE_MORPHO = 0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb;
    uint256 internal constant FIXTURE_CHAIN_ID = 8453;
    bytes32 internal constant DOMAIN_TYPEHASH = keccak256("EIP712Domain(uint256 chainId,address verifyingContract)");

    struct TestAsset {
        /// The real Robinhood ticker. The token, and its JSON keys (as in web/lib/deployments/robinhood-testnet.json),
        /// are "t" + symbol, for example tAAPL.
        string symbol;
        string name;
        /// Starting price, 8 decimals: the real mainnet Chainlink feed on 30 Nov 2026 (~07:20 UTC).
        int256 price;
        /// Fee tier of the real asset's mainnet Uniswap v3 pool (1e-6 units): the test exchange's fee.
        uint24 fee;
        /// LLTV of the real asset's usable mainnet Morpho market, 0 for invest only.
        uint256 lltv;
    }

    struct Fees {
        uint16 sipFeeBps;
        uint16 borrowFeeBps;
        uint16 earnFeeBps;
    }

    struct Config {
        /// The address that sends every call: the deployer (run()) or the calling contract (tests).
        address operator;
        address feeRecipient;
        Fees fees;
        /// The SaveEZ keeper bot wallet: runs due plans and may move the test prices.
        address keeper;
        uint32 maxPriceAge;
        uint16 keeperMaxSlippageBps;
    }

    struct Deployed {
        TestnetUSDG usdg;
        IMorpho morpho;
        address irm;
        TestnetSwapVenue venue;
        TestnetYieldVault yieldVault;
        ChainlinkPriceAdapter priceAdapter;
        PriceGuard priceGuard;
        ERC4626YieldAdapter yieldAdapter;
        VaultFactory factory;
        Payroll payroll;
        SipRouter router;
        GiftBox giftBox;
        /// Market sells and limit sell orders (src/SellRouter.sol), selling through the test exchange.
        SellRouter sellRouter;
        address[] tokens;
        address[] feeds;
        uint24[] fees;
        address[] oracles;
        address[] lendingAdapters;
        bytes32[] marketIds;
        uint32[] maxPriceAges;
    }

    /// @notice The 10 test assets: a representative set of the real SaveEZ vault assets, same order as mainnet.
    /// Borrowable (as on mainnet): NVDA, SPY, SPCX, GOOGL, AAPL.
    function assetList() public pure returns (TestAsset[] memory a) {
        a = new TestAsset[](10);
        a[0] = TestAsset("NVDA", "NVIDIA", 15118579095, 500, 0.625e18);
        a[1] = TestAsset("SPY", "S&P 500 ETF", 73340791292, 500, 0.77e18);
        a[2] = TestAsset("SPCX", "SpaceX", 13383857902, 500, 0.625e18);
        a[3] = TestAsset("QQQ", "Nasdaq-100 ETF", 65738043473, 500, 0);
        a[4] = TestAsset("META", "Meta", 63721701333, 3000, 0);
        a[5] = TestAsset("GOOGL", "Alphabet", 27949994352, 500, 0.625e18);
        a[6] = TestAsset("TSLA", "Tesla", 40922476850, 3000, 0);
        a[7] = TestAsset("AAPL", "Apple", 35911656759, 500, 0.625e18);
        a[8] = TestAsset("AMZN", "Amazon", 25845335760, 3000, 0);
        a[9] = TestAsset("MSFT", "Microsoft", 49715274644, 3000, 0);
    }

    // ------------------------------------------------------------------ config

    /// @notice Settings from env: TESTNET_KEEPER_ADDRESS (required), TESTNET_FEE_RECIPIENT (default: deployer),
    /// TESTNET_SIP_FEE_BPS / TESTNET_BORROW_FEE_BPS / TESTNET_EARN_FEE_BPS (default 15/10/10, at most 20),
    /// TESTNET_MAX_PRICE_AGE (default 26 h) and TESTNET_KEEPER_MAX_SLIPPAGE_BPS (default 100). TESTNET_ names so
    /// the mainnet settings in .env are never picked up by mistake.
    function configFromEnv(address operator) public view returns (Config memory c) {
        c.operator = operator;
        c.feeRecipient = vm.envOr("TESTNET_FEE_RECIPIENT", operator);
        c.keeper = vm.envOr("TESTNET_KEEPER_ADDRESS", address(0));
        c.fees = Fees(
            _bps(vm.envOr("TESTNET_SIP_FEE_BPS", uint256(15))),
            _bps(vm.envOr("TESTNET_BORROW_FEE_BPS", uint256(10))),
            _bps(vm.envOr("TESTNET_EARN_FEE_BPS", uint256(10)))
        );
        c.maxPriceAge = _age(vm.envOr("TESTNET_MAX_PRICE_AGE", uint256(DEFAULT_MAX_PRICE_AGE)));
        c.keeperMaxSlippageBps =
            _keeperSlippage(vm.envOr("TESTNET_KEEPER_MAX_SLIPPAGE_BPS", uint256(DEFAULT_KEEPER_MAX_SLIPPAGE_BPS)));
    }

    /// @notice The same rules as mainnet: chain, keeper set and a dedicated wallet (not the deployer, not the fee
    /// recipient), fees at most 20 bps, price age 10 minutes to 26 hours, keeper slippage 25 to 300 bps.
    function checkConfig(uint256 chainId, Config memory c) public pure {
        require(chainId == TESTNET_CHAIN_ID, WRONG_CHAIN);
        require(c.operator != address(0), "no deployer");
        require(c.feeRecipient != address(0), "fee recipient required");
        require(c.keeper != address(0), "Set TESTNET_KEEPER_ADDRESS (the SaveEZ keeper bot wallet)");
        require(c.keeper != c.operator, "TESTNET_KEEPER_ADDRESS must be its own wallet, not the deployer");
        require(c.keeper != c.feeRecipient, "TESTNET_KEEPER_ADDRESS must be its own wallet, not the fee recipient");
        require(
            c.fees.sipFeeBps <= MAX_FEE_BPS && c.fees.borrowFeeBps <= MAX_FEE_BPS && c.fees.earnFeeBps <= MAX_FEE_BPS,
            "fee above 20 bps"
        );
        _age(c.maxPriceAge);
        _keeperSlippage(c.keeperMaxSlippageBps);
    }

    function run() external {
        require(block.chainid == TESTNET_CHAIN_ID, WRONG_CHAIN);
        uint256 pk = vm.envUint("TESTNET_DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        Config memory c = configFromEnv(deployer);
        checkConfig(block.chainid, c);

        vm.startBroadcast(pk);
        Deployed memory d = deploy(c);
        vm.stopBroadcast();

        string memory json = toJson(d, c);
        bool broadcasting =
            vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
        string memory path = broadcasting
            ? vm.envOr("TESTNET_DEPLOYMENTS_FILE", string("deployments/robinhood-testnet.json"))
            : vm.envOr("TESTNET_DRYRUN_FILE", string("deployments/robinhood-testnet.dryrun.json"));
        if (!vm.exists("deployments")) vm.createDir("deployments", true);
        vm.writeJson(json, path);

        console2.log(
            broadcasting ? "SaveEZ TEST stack deployed to Robinhood Chain testnet." : "DRY RUN ONLY: nothing was sent."
        );
        console2.log("TEST MONEY, NO VALUE. Addresses saved to", path);
        console2.log("Test USDG (faucet)", address(d.usdg));
        console2.log("Payroll      ", address(d.payroll));
        console2.log("SipRouter    ", address(d.router));
        console2.log("PriceGuard   ", address(d.priceGuard));
        console2.log("VaultFactory ", address(d.factory));
        console2.log("Test exchange", address(d.venue));
        console2.log("SellRouter   ", address(d.sellRouter));
        console2.log("GiftBox      ", address(d.giftBox));
        console2.log("Morpho (test)", address(d.morpho));
        console2.log("Keeper       ", c.keeper);
        console2.log("Copy everything between the lines into web/lib/deployments/robinhood-testnet.json:");
        console2.log("-----BEGIN web/lib/deployments/robinhood-testnet.json-----");
        console2.log(json);
        console2.log("-----END web/lib/deployments/robinhood-testnet.json-----");
    }

    // ------------------------------------------------------------------ deploy

    /// @notice Deploys and wires everything. Every call is made by `c.operator` (the broadcasting deployer, or the
    /// calling contract in tests): it owns the test tokens, feeds, exchange and Morpho, and holds the tUSDG supply.
    function deploy(Config memory c) public returns (Deployed memory d) {
        checkConfig(block.chainid, c);
        TestAsset[] memory cfg = assetList();

        d.usdg = new TestnetUSDG(c.operator, INITIAL_USDG_SUPPLY);
        (d.morpho, d.irm) = _deployMorpho(c.operator);
        _deployAssets(d, cfg, c);
        d.priceAdapter = new ChainlinkPriceAdapter(d.tokens, d.feeds);
        _deployMarkets(d, cfg, c);

        d.priceGuard = new PriceGuard(
            IPriceAdapter(address(d.priceAdapter)),
            IERC20Metadata(address(d.usdg)),
            d.tokens,
            d.maxPriceAges,
            d.fees,
            address(0) // no sequencer uptime feed on Robinhood Chain, as on mainnet
        );
        _deployVenue(d, cfg, c);

        d.yieldVault = new TestnetYieldVault(IERC20(address(d.usdg)), YIELD_APR_BPS);
        d.usdg.transfer(address(d.yieldVault), YIELD_RESERVE);
        d.yieldAdapter = new ERC4626YieldAdapter(d.yieldVault);

        // The real SaveEZ contracts, exactly as the mainnet script deploys them.
        d.factory = new VaultFactory(
            d.tokens, d.lendingAdapters, address(d.yieldAdapter), c.feeRecipient, c.fees.borrowFeeBps, c.fees.earnFeeBps
        );
        IERC20 cash = IERC20(address(d.usdg));
        d.payroll =
            new Payroll(cash, d.factory, d.venue, c.feeRecipient, c.fees.sipFeeBps, MIN_SCHEDULE_INTERVAL, d.priceGuard);
        d.router = new SipRouter(
            cash, d.factory, d.venue, d.priceGuard, c.feeRecipient, c.fees.sipFeeBps, c.keeper, c.keeperMaxSlippageBps
        );
        d.giftBox = new GiftBox(cash, d.factory, d.venue, d.priceGuard);

        // Market sells and limit sell orders: the same SellRouter as mainnet, selling through the test exchange
        // (an ISellAdapter at the test feed price minus the asset's fee) under the same PriceGuard, with the same
        // keeper and keeper slippage cap as SipRouter. No fee, no owner; people switch it on in their own vault
        // (EmployeeVault.setSellRouter).
        d.sellRouter =
            new SellRouter(cash, d.factory, ISellAdapter(address(d.venue)), d.priceGuard, c.keeper, c.keeperMaxSlippageBps);
        require(
            address(d.sellRouter.sellAdapter()) == address(d.venue) && d.sellRouter.priceGuard() == d.priceGuard
                && d.sellRouter.factory() == d.factory && address(d.sellRouter.usdc()) == address(d.usdg),
            "SellRouter wiring mismatch"
        );
        require(
            d.sellRouter.keeper() == d.router.keeper()
                && d.sellRouter.keeperMaxSlippageBps() == d.router.keeperMaxSlippageBps(),
            "SellRouter keeper settings differ from SipRouter"
        );
    }

    /// @dev Morpho Blue and AdaptiveCurveIrm from the real runtime bytecode in test/fixtures (copied from Base).
    /// Deployed with a minimal init code that returns that exact runtime (Morpho's also stores the owner in slot 0,
    /// which is all Morpho's constructor does besides its immutable). Two immutables are patched in the copy:
    ///   - Morpho's DOMAIN_SEPARATOR (EIP-712, used only by setAuthorizationWithSig) is recomputed for chain 46630
    ///     and the new address, so signed authorizations work here too;
    ///   - the IRM's MORPHO address (only that Morpho may call borrowRate) is set to the new Morpho.
    /// Each value is found exactly twice in its bytecode, and the result is checked after deployment.
    function _deployMorpho(address owner) internal returns (IMorpho morpho, address irm) {
        bytes memory morphoCode = vm.parseBytes(vm.trim(vm.readFile("test/fixtures/morpho.hex")));
        bytes memory irmCode = vm.parseBytes(vm.trim(vm.readFile("test/fixtures/irm.hex")));

        address predicted = vm.computeCreateAddress(owner, vm.getNonce(owner));
        bytes32 oldDs = keccak256(abi.encode(DOMAIN_TYPEHASH, FIXTURE_CHAIN_ID, FIXTURE_MORPHO));
        bytes32 newDs = keccak256(abi.encode(DOMAIN_TYPEHASH, block.chainid, predicted));
        require(
            _replaceAll(morphoCode, abi.encodePacked(oldDs), abi.encodePacked(newDs)) == 2,
            "Morpho fixture: DOMAIN_SEPARATOR not found"
        );
        morpho = IMorpho(_create(_initCode(morphoCode, true, owner)));
        require(address(morpho) == predicted, "Morpho deployed at an unexpected address");
        require(morpho.owner() == owner, "Morpho owner not set");
        (bool ok, bytes memory ret) = address(morpho).staticcall(abi.encodeWithSignature("DOMAIN_SEPARATOR()"));
        require(ok && abi.decode(ret, (bytes32)) == newDs, "Morpho DOMAIN_SEPARATOR mismatch");

        require(
            _replaceAll(irmCode, abi.encodePacked(FIXTURE_MORPHO), abi.encodePacked(address(morpho))) == 2,
            "IRM fixture: MORPHO address not found"
        );
        irm = _create(_initCode(irmCode, false, address(0)));
        (ok, ret) = irm.staticcall(abi.encodeWithSignature("MORPHO()"));
        require(ok && abi.decode(ret, (address)) == address(morpho), "IRM MORPHO mismatch");

        morpho.enableIrm(irm);
    }

    function _deployAssets(Deployed memory d, TestAsset[] memory cfg, Config memory c) internal {
        uint256 n = cfg.length;
        d.tokens = new address[](n);
        d.feeds = new address[](n);
        d.fees = new uint24[](n);
        d.maxPriceAges = new uint32[](n);
        for (uint256 i; i < n; ++i) {
            TestnetStockToken t = new TestnetStockToken(
                string.concat("SaveEZ Test ", cfg[i].name), string.concat("t", cfg[i].symbol), c.operator
            );
            TestnetPriceFeed f =
                new TestnetPriceFeed(string.concat("SaveEZ Test ", cfg[i].symbol, " / USD"), cfg[i].price, c.operator);
            // The keeper wallet runs the price bot (script/TestnetPrices.s.sol).
            f.setUpdater(c.keeper, true);
            d.tokens[i] = address(t);
            d.feeds[i] = address(f);
            d.fees[i] = cfg[i].fee;
            d.maxPriceAges[i] = c.maxPriceAge;
        }
    }

    /// @dev One Morpho market per borrowable asset: tUSDG loan, the test token as collateral, an oracle reading the
    /// test feed (FeedOracle, tUSDG = 1 USD), the AdaptiveCurveIrm and the mainnet market's LLTV; seeded with
    /// MARKET_LIQUIDITY by the deployer.
    function _deployMarkets(Deployed memory d, TestAsset[] memory cfg, Config memory c) internal {
        uint256 n = cfg.length;
        d.oracles = new address[](n);
        d.lendingAdapters = new address[](n);
        d.marketIds = new bytes32[](n);
        d.usdg.approve(address(d.morpho), type(uint256).max);
        for (uint256 i; i < n; ++i) {
            if (cfg[i].lltv == 0) continue;
            if (!d.morpho.isLltvEnabled(cfg[i].lltv)) d.morpho.enableLltv(cfg[i].lltv);
            FeedOracle oracle = new FeedOracle(IAggregatorV3(d.feeds[i]), d.tokens[i], address(d.usdg));
            MarketParams memory p = MarketParams(address(d.usdg), d.tokens[i], address(oracle), d.irm, cfg[i].lltv);
            d.morpho.createMarket(p);
            MorphoLendingAdapter adapter = new MorphoLendingAdapter(d.morpho, p);
            d.morpho.supply(p, MARKET_LIQUIDITY, 0, c.operator, "");
            d.oracles[i] = address(oracle);
            d.lendingAdapters[i] = address(adapter);
            d.marketIds[i] = adapter.marketId();
        }
        d.usdg.approve(address(d.morpho), 0);
    }

    /// @dev The test exchange, seeded with stock and tUSDG inventory, checked against PriceGuard like mainnet.
    function _deployVenue(Deployed memory d, TestAsset[] memory cfg, Config memory c) internal {
        d.venue = new TestnetSwapVenue(
            IERC20(address(d.usdg)), IPriceAdapter(address(d.priceAdapter)), d.tokens, d.fees, c.operator
        );
        d.usdg.transfer(address(d.venue), VENUE_USDG);
        for (uint256 i; i < cfg.length; ++i) {
            TestnetStockToken(d.tokens[i]).mint(address(d.venue), VENUE_STOCK);
            string memory s = cfg[i].symbol;
            // The guard's floor allows for exactly the fee of the venue the adapter swaps in (D-C-07).
            require(d.priceGuard.poolFeeOf(d.tokens[i]) == d.venue.feeOf(d.tokens[i]), string.concat(s, ": fee mismatch"));
            // The test tokens carry the corporate-action flag like the real ones; the guard must honour it (D-C-01).
            require(d.priceGuard.hasOraclePauseFlag(d.tokens[i]), string.concat(s, ": no oraclePaused()"));
        }
    }

    // ------------------------------------------------------------------ JSON

    /// @notice The deployment record: the keys of web/lib/deployments/robinhood.json, with the test tickers (tNVDA,
    /// ...) as asset symbols like web/lib/deployments/robinhood-testnet.json, plus "testnet": true, the faucet keys
    /// and a few test extras.
    /// Infrastructure the testnet does not have (Uniswap v3, Morpho's oracle factory, USDG / USD feed, the Robinhood
    /// registry, WETH, SwapRouter02, QuoterV2) is address(0). Each asset's "Pool" is the test exchange.
    function toJson(Deployed memory d, Config memory c) public returns (string memory json) {
        string memory k = "saveez-robinhood-testnet";
        _jsonCommon(k, d, c);
        TestAsset[] memory cfg = assetList();
        string[] memory symbols = new string[](cfg.length);
        for (uint256 i; i < cfg.length; ++i) {
            symbols[i] = string.concat("t", cfg[i].symbol);
            _jsonAsset(k, d, cfg[i], i);
        }
        vm.serializeString(k, "assetSymbols", symbols);
        json = vm.serializeAddress(k, "yieldAdapter", address(d.yieldAdapter));
    }

    function _jsonCommon(string memory k, Deployed memory d, Config memory c) internal {
        vm.serializeBool(k, "testnet", true);
        vm.serializeString(k, "network", "robinhood-testnet");
        vm.serializeString(k, "notice", "TEST MONEY, NO VALUE. Test tokens, test prices and a test exchange.");
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "deployer", c.operator);
        vm.serializeAddress(k, "feeRecipient", c.feeRecipient);
        vm.serializeAddress(k, "keeper", c.keeper);
        vm.serializeUint(k, "keeperMaxSlippageBps", c.keeperMaxSlippageBps);
        vm.serializeUint(k, "sipFeeBps", c.fees.sipFeeBps);
        vm.serializeUint(k, "borrowFeeBps", c.fees.borrowFeeBps);
        vm.serializeUint(k, "earnFeeBps", c.fees.earnFeeBps);
        vm.serializeUint(k, "minScheduleInterval", MIN_SCHEDULE_INTERVAL);
        vm.serializeUint(k, "maxPriceAge", c.maxPriceAge);
        vm.serializeAddress(k, "sequencerUptimeFeed", address(0));
        vm.serializeAddress(k, "uniswapV3Factory", address(0));
        vm.serializeAddress(k, "morphoOracleFactory", address(0));
        vm.serializeAddress(k, "usdg", address(d.usdg));
        vm.serializeAddress(k, "usdc", address(d.usdg));
        vm.serializeAddress(k, "usdgFeed", address(0));
        vm.serializeAddress(k, "faucet", address(d.usdg));
        vm.serializeUint(k, "faucetAmount", d.usdg.FAUCET_AMOUNT());
        vm.serializeUint(k, "faucetCooldown", d.usdg.FAUCET_COOLDOWN());
        vm.serializeString(k, "faucetFunction", "faucet()");
        vm.serializeString(k, "ethFaucetUrl", "https://faucet.testnet.chain.robinhood.com");
        vm.serializeAddress(k, "morpho", address(d.morpho));
        vm.serializeAddress(k, "morphoIrm", d.irm);
        vm.serializeAddress(k, "yieldVault", address(d.yieldVault));
        vm.serializeUint(k, "yieldVaultAprBps", YIELD_APR_BPS);
        vm.serializeAddress(k, "stockTokenRegistry", address(0));
        vm.serializeAddress(k, "weth", address(0));
        vm.serializeAddress(k, "swapRouter02", address(0));
        vm.serializeAddress(k, "quoterV2", address(0));
        vm.serializeAddress(k, "permit2", PERMIT2);
        vm.serializeAddress(k, "multicall3", MULTICALL3);
        vm.serializeAddress(k, "payroll", address(d.payroll));
        vm.serializeAddress(k, "sipRouter", address(d.router));
        vm.serializeAddress(k, "priceGuard", address(d.priceGuard));
        vm.serializeAddress(k, "vaultFactory", address(d.factory));
        vm.serializeAddress(k, "vaultImplementation", d.factory.implementation());
        vm.serializeAddress(k, "priceAdapter", address(d.priceAdapter));
        vm.serializeAddress(k, "swapAdapter", address(d.venue));
        vm.serializeAddress(k, "testSwapVenue", address(d.venue));
        vm.serializeAddress(k, "sellAdapter", address(d.venue));
        vm.serializeAddress(k, "sellRouter", address(d.sellRouter));
        vm.serializeAddress(k, "giftBox", address(d.giftBox));
    }

    function _jsonAsset(string memory k, Deployed memory d, TestAsset memory a, uint256 i) internal {
        string memory s = string.concat("t", a.symbol);
        vm.serializeAddress(k, s, d.tokens[i]);
        vm.serializeString(k, string.concat(s, "RealTicker"), a.symbol);
        vm.serializeString(k, string.concat(s, "Name"), string.concat("SaveEZ Test ", a.name));
        vm.serializeAddress(k, string.concat(s, "Feed"), d.feeds[i]);
        vm.serializeInt(k, string.concat(s, "StartPrice"), a.price);
        vm.serializeAddress(k, string.concat(s, "Pool"), address(d.venue));
        vm.serializeUint(k, string.concat(s, "PoolFee"), a.fee);
        vm.serializeAddress(k, string.concat(s, "Oracle"), d.oracles[i]);
        vm.serializeAddress(k, string.concat(s, "LendingAdapter"), d.lendingAdapters[i]);
        vm.serializeBytes32(k, string.concat(s, "MarketId"), d.marketIds[i]);
        vm.serializeUint(k, string.concat(s, "Lltv"), a.lltv);
        vm.serializeUint(k, string.concat(s, "MaxPriceAge"), d.maxPriceAges[i]);
    }

    // ------------------------------------------------------------------ helpers

    function bps(uint256 v) public pure returns (uint16) {
        return _bps(v);
    }

    function priceAge(uint256 v) public pure returns (uint32) {
        return _age(v);
    }

    function keeperSlippage(uint256 v) public pure returns (uint16) {
        return _keeperSlippage(v);
    }

    function _bps(uint256 v) internal pure returns (uint16) {
        require(v <= MAX_FEE_BPS, "fee above 20 bps (0.2%)");
        return uint16(v);
    }

    function _age(uint256 v) internal pure returns (uint32) {
        require(v >= MIN_PRICE_AGE && v <= MAX_PRICE_AGE, "price age must be between 10 minutes and 26 hours");
        return uint32(v);
    }

    function _keeperSlippage(uint256 v) internal pure returns (uint16) {
        require(
            v >= MIN_KEEPER_MAX_SLIPPAGE_BPS && v <= MAX_KEEPER_MAX_SLIPPAGE_BPS,
            "keeper max slippage must be between 25 and 300 bps"
        );
        return uint16(v);
    }

    /// @dev Init code that (optionally) stores `owner` in slot 0, then returns `runtime` as the contract's code:
    ///   [PUSH20 owner PUSH1 0 SSTORE] PUSH2 len DUP1 PUSH2 offset PUSH1 0 CODECOPY PUSH1 0 RETURN <runtime>
    function _initCode(bytes memory runtime, bool storeOwner, address owner) internal pure returns (bytes memory) {
        require(runtime.length > 0 && runtime.length <= 24_576, "bad runtime size");
        bytes memory pre = storeOwner ? abi.encodePacked(hex"73", owner, hex"600055") : bytes("");
        uint16 offset = uint16(pre.length + 13);
        return abi.encodePacked(
            pre, hex"61", uint16(runtime.length), hex"80", hex"61", offset, hex"6000", hex"39", hex"6000", hex"f3", runtime
        );
    }

    function _create(bytes memory initCode) internal returns (address addr) {
        assembly {
            addr := create(0, add(initCode, 0x20), mload(initCode))
        }
        require(addr != address(0) && addr.code.length > 0, "create failed");
    }

    /// @dev Replaces every occurrence of `from` in `code` with `to` (same length), returns how many.
    function _replaceAll(bytes memory code, bytes memory from, bytes memory to) internal pure returns (uint256 count) {
        require(from.length == to.length && from.length > 0, "bad patch");
        uint256 m = from.length;
        if (code.length < m) return 0;
        for (uint256 i; i <= code.length - m; ++i) {
            if (code[i] != from[0]) continue;
            bool hit = true;
            for (uint256 j = 1; j < m; ++j) {
                if (code[i + j] != from[j]) {
                    hit = false;
                    break;
                }
            }
            if (!hit) continue;
            for (uint256 j; j < m; ++j) {
                code[i + j] = to[j];
            }
            ++count;
            i += m - 1;
        }
    }
}
