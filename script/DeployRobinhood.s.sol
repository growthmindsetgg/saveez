// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IMorpho, IMorphoOracle, MarketParams} from "../src/interfaces/IMorpho.sol";
import {IPriceAdapter, ISellAdapter} from "../src/interfaces/IAdapters.sol";
import {MorphoLendingAdapter} from "../src/adapters/MorphoLendingAdapter.sol";
import {ChainlinkPriceAdapter} from "../src/adapters/ChainlinkPriceAdapter.sol";
import {ERC4626YieldAdapter} from "../src/adapters/ERC4626YieldAdapter.sol";
import {UniswapV3SwapAdapter} from "../src/adapters/UniswapV3SwapAdapter.sol";
import {VaultFactory} from "../src/VaultFactory.sol";
import {Payroll} from "../src/Payroll.sol";
import {SipRouter} from "../src/SipRouter.sol";
import {GiftBox} from "../src/GiftBox.sol";
import {PriceGuard} from "../src/PriceGuard.sol";
import {SellRouter} from "../src/SellRouter.sol";

interface IMorphoOracleFactoryLike {
    function isMorphoChainlinkOracleV2(address oracle) external view returns (bool);
}

interface IMorphoChainlinkOracleV2Like {
    function BASE_VAULT() external view returns (address);
    function BASE_FEED_1() external view returns (address);
    function BASE_FEED_2() external view returns (address);
    function QUOTE_VAULT() external view returns (address);
    function QUOTE_FEED_1() external view returns (address);
    function QUOTE_FEED_2() external view returns (address);
    function SCALE_FACTOR() external view returns (uint256);
}

/// The oracle the largest Robinhood Morpho markets use (SPCX, GOOGL, AAPL). Not made by Morpho's factory.
interface ICustomOracleLike {
    function token() external view returns (address);
    function baseFeed() external view returns (address);
    function quoteFeed() external view returns (address);
    function SCALE_FACTOR() external view returns (uint256);
}

interface IFeedLike {
    function owner() external view returns (address);
    function description() external view returns (string memory);
    function decimals() external view returns (uint8);
    function aggregator() external view returns (address);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

interface IV3PoolLike {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function fee() external view returns (uint24);
    function liquidity() external view returns (uint128);
    function slot0() external view returns (uint160 sqrtPriceX96, int24, uint16, uint16, uint16, uint8, bool);
}

interface IV3FactoryLike {
    function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address);
}

interface IMorphoIrmCheck {
    function isIrmEnabled(address irm) external view returns (bool);
}

/// @notice Deploys SaveEZ to Robinhood Chain MAINNET (chain 4663) with REAL adapters only. Nothing here is a mock.
///
/// REAL: Paxos USDG (the cash token), Robinhood stock and ETF tokens, their Chainlink feeds, Uniswap v3
/// TOKEN/USDG pools, existing Morpho Blue markets (never created or funded here) and the Steakhouse USDG
/// vault (ERC-4626, Morpho Vault V2) for idle cash. Every address comes from docs/robinhood-assets.json.
///
/// THE USER RUNS THIS, NEVER AN ASSISTANT. Steps: docs/MAINNET.md. It refuses to run unless
///   - the chain is Robinhood Chain (4663),
///   - CONFIRM_MAINNET is exactly "I understand this costs real money",
///   - FEE_RECIPIENT and KEEPER_ADDRESS are set, the keeper is a dedicated key (not the deployer, not the fee
///     recipient), every fee is at most 20 bps (0.2%), MAX_PRICE_AGE is at most 26 hours and
///     KEEPER_MAX_SLIPPAGE_BPS (default 100 = 1%) is between 25 and 300.
/// A dry run (no --broadcast) writes deployments/robinhood.dryrun.json; only a broadcast writes
/// deployments/robinhood.json.
///
/// Provenance checks (audit L-07, delta audit D-C-04 / D-C-08), all against the live chain before anything is
/// deployed:
///   - every token is a genuine Robinhood stock token: the exact Robinhood beacon-proxy code, the Robinhood
///     registry in its EIP-1967 beacon slot and a minted supply (only Robinhood's minter role can mint, so a
///     clone of the proxy on the same beacon stays at zero supply and cannot seed a pool);
///   - every pool is the one the canonical Uniswap v3 factory returns for getPool(token, USDG, fee), holds at
///     least 10,000 USDG and enough in-range liquidity to absorb 1,000 USDG within about 2% of its price, and
///     the swap adapter derives the same pool from the factory itself;
///   - every feed is a Chainlink proxy operated by Chainlink (the exact proxy code and owner of the USDG / USD
///     feed) and is bound to its token: exact description, 8 decimals, a positive answer updated within 4 days;
///     the token's symbol matches and it has 18 decimals; no two assets share a token or a feed;
///   - every lending market lends USDG against that token at the expected LLTV and IRM, has at least
///     10,000 USDG supplied, and its oracle reads the same Chainlink feed SaveEZ uses (the same proxy, or a
///     proxy with the same aggregator and description, such as the SVR proxy) and agrees with it within 0.5%:
///       * NVDA, SPY: a MorphoChainlinkOracleV2 created by Morpho's oracle factory, plain shape, scale recomputed;
///       * SPCX, GOOGL, AAPL: a custom oracle (stateless, no owner, no storage writes; inspected on chain) pinned
///         by its exact code hash, bound to the token, the feed and USDG / USD;
///   - the yield vault is an ERC-4626 vault whose asset() is USDG.
///
/// SellRouter (market sells and limit sell orders) sells through the same UniswapV3SwapAdapter (the same checked
/// canonical pools) under the same PriceGuard, with the same keeper and keeper slippage cap as SipRouter. It has
/// no fee and no owner; people switch it on in their own vault (EmployeeVault.setSellRouter).
///
/// No sequencer uptime feed exists for Robinhood Chain, so PriceGuard is deployed with address(0). PriceGuard is
/// given each asset's pool fee (checked equal to the swap adapter's) and must find `oraclePaused()` on every token.
/// The asset list and lending markets are FIXED FOREVER once deployed (VaultFactory has no owner).
contract DeployRobinhood is Script {
    uint256 public constant ROBINHOOD_CHAIN_ID = 4663;
    string internal constant CONFIRMATION = "I understand this costs real money";
    string internal constant WRONG_CHAIN = "SaveEZ deploy: Robinhood Chain (4663) only";

    /// Paxos Global Dollar (6 decimals). Upgradeable, admin-controlled (pause, freeze, supply roles).
    IERC20 public constant USDG = IERC20(0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168);
    IMorpho public constant MORPHO = IMorpho(0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010);
    address public constant IRM = 0x2BD3d5965B26B51814AC95127B2b80dD6CcC0fa1; // AdaptiveCurveIrm
    address public constant MORPHO_ORACLE_FACTORY = 0xB7c16F6F8cF531447Bf27Ca7220f981E79C9cdF2;
    address public constant UNISWAP_V3_FACTORY = 0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;
    /// Steakhouse USDG (steakUSDG), a Morpho Vault V2 (ERC-4626).
    IERC4626 public constant YIELD_VAULT = IERC4626(0xBeEff033F34C046626B8D0A041844C5d1A5409dd);
    /// Chainlink USDG / USD (standard proxy). Market oracles may read its SVR proxy (same aggregator).
    address public constant USDG_USD_FEED = 0x61B7e5650328764B076A108EFF5fa7282a1B9aD2;
    /// Robinhood Chain has NO Chainlink L2 sequencer uptime feed (Chainlink directory, November 2026).
    address public constant SEQUENCER_UPTIME_FEED = address(0);
    /// Shared Robinhood stock-token registry: upgrade beacon, blocklist and global pause (informational).
    address public constant STOCK_TOKEN_REGISTRY = 0xe10b6f6B275de231345c20D14Ab812db62151b00;
    /// EIP-1967 beacon slot, bytes32(uint256(keccak256("eip1967.proxy.beacon")) - 1). Every Robinhood stock token
    /// holds STOCK_TOKEN_REGISTRY here (read on chain for all 22 assets, 29 Nov 2026).
    bytes32 public constant BEACON_SLOT = 0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50;
    /// Runtime code hash of every Robinhood stock token: a 283-byte beacon proxy with STOCK_TOKEN_REGISTRY embedded
    /// as an immutable (identical for all 22 assets, 29 Nov 2026).
    bytes32 public constant ROBINHOOD_TOKEN_CODEHASH = 0x6c1fdd40002dcb440c7fff6a84171404d279ccb057803b65826f7546acd65630;
    /// Runtime code hash of the Chainlink EACAggregatorProxy behind every feed used here, USDG / USD included.
    bytes32 public constant CHAINLINK_PROXY_CODEHASH = 0xbd6f524cdc4268b6bd1bb6f77a8821faeea9c52ee9e0afa0b6d948ce82c966c2;
    /// Owner of every Chainlink feed proxy used here, USDG / USD included (read on chain, 29 Nov 2026). Ownership of
    /// a proxy is two-step (the new owner must accept), so a copied proxy cannot claim this owner.
    address public constant CHAINLINK_FEED_OWNER = 0xeE27D5Ae494300902D90454e8630A3F1C68c9C52;
    // Other infrastructure the app reads (not used by the contracts; printed for web/lib/deployments).
    address internal constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address internal constant SWAP_ROUTER_02 = 0xCaf681a66D020601342297493863E78C959E5cb2;
    address internal constant QUOTER_V2 = 0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal constant MULTICALL3 = 0xcA11bde05977b3631167028862bE2a173976CA11;

    /// Same cap the contracts enforce (VaultFactory.MAX_FEE_BPS, SipRouter.MAX_SIP_FEE_BPS, Payroll).
    uint256 public constant MAX_FEE_BPS = 20;
    /// Oldest price a recurring buy may use, for every asset. Robinhood feeds have a 24 h heartbeat and hold
    /// their last price over weekends and holidays (42 to 62 h old on a Sunday), so weekend buys wait for
    /// Monday. The 24/7 feed variants were measured on chain with gaps of up to 24 h between updates, so a
    /// 2 h limit would refuse most off-hours buys; SaveEZ uses the standard feeds (the ones the Morpho
    /// market oracles read) for every asset.
    uint32 public constant DEFAULT_MAX_PRICE_AGE = 26 hours;
    uint32 public constant MIN_PRICE_AGE = 10 minutes;
    /// At most 26 hours (delta audit D-C-08): a longer limit would let Friday's closing price guard buys all
    /// weekend while the pools keep trading.
    uint32 public constant MAX_PRICE_AGE = 26 hours;
    /// Default cap on how far below the oracle (after the pool fee) a keeper-triggered buy may fill (D-C-02).
    uint16 public constant DEFAULT_KEEPER_MAX_SLIPPAGE_BPS = 100;
    uint16 public constant MIN_KEEPER_MAX_SLIPPAGE_BPS = 25;
    uint16 public constant MAX_KEEPER_MAX_SLIPPAGE_BPS = 300;
    /// A feed must have been updated within this long at deploy time (a long weekend is about 3.5 days).
    uint256 public constant MAX_FEED_AGE_AT_DEPLOY = 4 days;
    /// Every pool must hold at least this much USDG (D-C-04 / D-C-08; the smallest listed pool held 29k).
    uint256 public constant MIN_POOL_USDG = 10_000e6;
    /// ... and enough in-range liquidity that this much USDG moves its price by no more than about 2% (the thinnest
    /// listed pools, PLTR and COIN, absorbed about 2,400 and 2,900 USDG on 29 Nov 2026; on 3 Dec 2026 COIN's had
    /// fallen to about 704 USDG, so COIN was removed from assetList()).
    uint256 public constant MIN_POOL_DEPTH_USDG = 1_000e6;
    /// Most a market oracle may differ from SaveEZ's feed, in bps (D-C-08; the custom oracle's double multiplier,
    /// D-C-10, was 0.02% to 0.11% on 29 Nov 2026).
    uint256 public constant MAX_ORACLE_GAP_BPS = 50;
    uint32 public constant MIN_SCHEDULE_INTERVAL = 1 days;
    /// A lending market must have at least this much USDG supplied to be offered ("usable").
    uint256 public constant MIN_MARKET_SUPPLY = 10_000e6;
    uint8 internal constant TOKEN_DECIMALS = 18;
    uint8 internal constant FEED_DECIMALS = 8;

    enum OracleKind {
        None,
        MorphoChainlinkV2,
        Custom
    }

    struct AssetCfg {
        string symbol;
        address token;
        /// Chainlink standard proxy (8 decimals), the price SaveEZ shows and protects recurring buys with.
        address feed;
        /// Exact description() of the feed: binds the feed to the token (audit L-07).
        string feedDescription;
        /// Uniswap v3 TOKEN/USDG pool and its fee tier.
        address pool;
        uint24 fee;
        /// Existing usable Morpho market (USDG loan, this token as collateral), or 0 for invest only.
        bytes32 marketId;
        uint256 lltv;
        address oracle;
        OracleKind oracleKind;
        /// For a custom oracle: its exact runtime code hash.
        bytes32 oracleCodeHash;
    }

    struct Fees {
        uint16 sipFeeBps;
        uint16 borrowFeeBps;
        uint16 earnFeeBps;
    }

    /// @notice Everything deploy() needs. run() fills it from env (configFromEnv); tests build it directly.
    struct Config {
        address feeRecipient;
        Fees fees;
        /// The SaveEZ keeper bot's address: may run due recurring plans (users can opt out). Required.
        address keeper;
        /// Oldest price for every asset and for GiftBox, in seconds (10 minutes to 26 hours).
        uint32 maxPriceAge;
        /// Most a keeper-triggered recurring buy may fill below the oracle, after the pool fee (25 to 300 bps).
        uint16 keeperMaxSlippageBps;
    }

    struct Deployed {
        ChainlinkPriceAdapter priceAdapter;
        PriceGuard priceGuard;
        UniswapV3SwapAdapter swapAdapter;
        ERC4626YieldAdapter yieldAdapter;
        VaultFactory factory;
        Payroll payroll;
        SipRouter router;
        GiftBox giftBox;
        address[] lendingAdapters;
        uint32[] maxPriceAges;
        /// Market sells and limit sell orders (no fee, no owner).
        SellRouter sellRouter;
    }

    /// @notice The 21 SaveEZ assets: every token with tier "sip" or "borrow" in docs/robinhood-assets.json.
    /// Borrowable only where the Morpho market is usable (>= 10k USDG supplied): NVDA, SPY, SPCX, GOOGL, AAPL.
    /// The other 16 have only dust markets and are invest only. The CRWV market (priced with the CRCL feed)
    /// is excluded; CRWV is not a SIP asset. COIN was dropped on 3 Dec 2026: its v3 pool's in-range depth
    /// (about 704 USDG) was under MIN_POOL_DEPTH_USDG, so it is tier "buy-once" now.
    function assetList() public view virtual returns (AssetCfg[] memory a) {
        a = new AssetCfg[](21);
        a[0] = _asset("NVDA", 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC, 0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15, "RHNVDA / USD", 0xd4EB21209C4D6093f80B5b84f5C45cc093EA14a3, 500);
        _market(a[0], 0xf5ff7d546af5e72f3912d2aa723088fd0bf66fddc158714995637714d9db6e4c, 0.625e18, 0x37CF511fA79B8446f1C23D6a81Df117F28240bE0, OracleKind.MorphoChainlinkV2, bytes32(0));
        a[1] = _asset("SPY", 0x117cc2133c37B721F49dE2A7a74833232B3B4C0C, 0x319724394D3A0e3669269846abE664Cd621f9f6A, "RHSPY / USD", 0xa7Bb1AC63BBaB0C44316E6c8C455213441689167, 500);
        _market(a[1], 0xeb1739b2a69dd22a4285d366a06698a01018b37c24d2994fefe19cc72f313613, 0.77e18, 0xae67AE490E82F186F34977Cb6ed117b2585ECf6F, OracleKind.MorphoChainlinkV2, bytes32(0));
        a[2] = _asset("SPCX", 0x4a0E65A3EcceC6dBe60AE065F2e7bb85Fae35eEa, 0xB265810950ba6c5C0Ff821c9963014a56fD8Bffb, "Robinhood SPCX / USD", 0xc61284332117c3FB23A2A56cceFFD07F7aF60029, 500);
        _market(a[2], 0x9b4b47cdf7e295341c6c6cdfd3efb9805c4a5b3d580dba0c0c39d3a4232b297b, 0.625e18, 0x872F9D8955B34e841227a92dE755cd63042Ab7A5, OracleKind.Custom, 0x16bca29b3028c00e83b2b743b29a17999239f7434cf4f063674515a56595c5e8);
        a[3] = _asset("MSTR", 0xec262a75e413fAfD0dF80480274532C79D42da09, 0x396118bdFB181e6240E74D243F266B061c0edc3D, "Robinhood MSTR / USD", 0x17578C0e0D15da44f31677263114F71aE76653EA, 10000);
        a[4] = _asset("QQQ", 0xD5f3879160bc7c32ebb4dC785F8a4F505888de68, 0x80901d846d5D7B030F26B480776EE3b29374C2ae, "Robinhood QQQ / USD", 0xD60A5d14dB690B7Afad71F76B108071D7175597d, 500);
        a[5] = _asset("META", 0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35, 0x7C38C00C30BEe9378381E7B6135d7283356D71b1, "Robinhood META / USD", 0x107a7Cb40d8665360ba10E59471Af06150A50922, 3000);
        a[6] = _asset("CRCL", 0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5, 0x6652eDf64bA3731C4F2D3ce821A0Fb1f1f6b482a, "Robinhood CRCL / USD", 0x654E4143e82a5824445Ade0824351C2A9ACD95a8, 3000);
        a[7] = _asset("GOOGL", 0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3, 0xF6f373a037c30F0e5010d854385cA89185AE638b, "Robinhood GOOGL / USD", 0x34D0dC122CF9A8Eb296fC5e0D3A233625D7d19b7, 500);
        _market(a[7], 0x7fa81b10e5d21b2e4c571f862442bc11aff2ed14f02335868d0ff933fd40d0ba, 0.625e18, 0x12Ec3474D1e321e0aAB065278B97FBC7eDa5F424, OracleKind.Custom, 0x3aab2560180c187329bf3a77897f6229a262fd4eee8ee1056b8356c8b57923c9);
        a[8] = _asset("TSLA", 0x322F0929c4625eD5bAd873c95208D54E1c003b2d, 0x4A1166a659A55625345e9515b32adECea5547C38, "RHTSLA / USD", 0xf4ACdAEEB7022862A763C9B1B885e11191c889E3, 3000);
        a[9] = _asset("USO", 0xa30FA36Db767ad9eD3f7a60fC79526fB4d56D344, 0x75a9c76Ef439e2C7c2E5a34Ab105EcFe3766431c, "RHUSO / USD", 0x02175608F1b5E6b5ed221cCFdC7Be197D111D915, 3000);
        a[10] = _asset("AAPL", 0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9, 0x6B22A786bAa607d76728168703a39Ea9C99f2cD0, "Robinhood AAPL / USD", 0xAae0d815EE56e4092a5E5C2911E676Fea50B2d6D, 500);
        _market(a[10], 0xdeb4782d012d5fd3b24962538c2f6559049d70bda4dabd2e4212dacb96c28d45, 0.625e18, 0xD625d488D552775D2867194C618B945E5dDfE097, OracleKind.Custom, 0x1fbc6d30920a1b8cca852864460f317c72a14a6b7228f3fae202152b7d2f9fd3);
        a[11] = _asset("MU", 0xfF080c8ce2E5feadaCa0Da81314Ae59D232d4afD, 0x425EEFdCf05ed6526C3cE61Af99429A228a6d596, "RHMU / USD", 0xd057B1Bc54917855BBee58eAd58647f47caB35E5, 3000);
        a[12] = _asset("AMZN", 0x12f190a9F9d7D37a250758b26824B97CE941bF54, 0xD5a1508ceD74c084eBf3cBe853e2C968fB2a651C, "Robinhood AMZN / USD", 0x8AC92DA74AB5F3b1d024Dc1943Ad7e15Dc4179Ef, 3000);
        a[13] = _asset("AMD", 0x86923f96303D656E4aa86D9d42D1e57ad2023fdC, 0x943A29E7ae51A4798823ca9eEd2ed533B2A22C72, "RHAMD / USD", 0x48D284A2A4d3DC1b3Da08231Fe44317e7e7Aa51f, 3000);
        a[14] = _asset("PLTR", 0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A, 0x820ABedFF239034956B7A9d2F0a331f9F075eB4c, "Robinhood PLTR / USD", 0x851680416A4f4E1c463d45171d61ACDdBc8554c0, 3000);
        a[15] = _asset("INTC", 0xc72b96e0E48ecd4DC75E1e45396e26300BC39681, 0x3f390C5C24628Ac7C489515402235FeAD71D1913, "RHINTC / USD", 0x2e5a92f5013a64661A49312111be2e8aBd33F56a, 3000);
        a[16] = _asset("MSFT", 0xe93237C50D904957Cf27E7B1133b510C669c2e74, 0x45C3C877C15E6BA2EBB19eA114Ea508d14C1Af2E, "RHMSFT / USD", 0xeb60bCD1D920ad6E102690CCFC6fB488899E1510, 3000);
        a[17] = _asset("GME", 0x1b0E319c6A659F002271B69dB8A7df2F911c153E, 0x27C71df6A64fB476468EdF256CF72c038baB5B67, "Robinhood GME / USD", 0xE9713f453aDB9245B19559790c96F470a18F2fDF, 10000);
        a[18] = _asset("SLV", 0x411eFb0E7f985935DAec3D4C3ebaEa0d0AD7D89f, 0x209b73908e92Ae021826eD79609845451Ecba2ce, "Robinhood SLV / USD", 0x8cB787e6c315D464775289BaD00FDD67d53Ecb3D, 3000);
        a[19] = _asset("SGOV", 0x92FD66527192E3e61d4DDd13322Aa222DE86F9B5, 0xa0DF4ee0fFf975306345875E3548Fcc519577A11, "Robinhood SGOV-USD", 0xfAb520051f96F4D2a32c22B6a3dD7fFfdf231bFe, 3000);
        a[20] = _asset("DELL", 0x941AE714EC6D8130c7B75d67160Ca08f1e7d11Dd, 0x1C6c8cADBe02E19129c39dDB92281cE4c0bf206b, "Robinhood DELL-USD", 0xc30c89cB7815A1488b7998D15eEC73961707Fc5a, 10000);
    }

    /// @notice Reads fees from env (SIP_FEE_BPS, BORROW_FEE_BPS, EARN_FEE_BPS; defaults 15/10/10), capped at 20 bps.
    function feesFromEnv() public view returns (Fees memory) {
        return Fees(
            _bps(vm.envOr("SIP_FEE_BPS", uint256(15))),
            _bps(vm.envOr("BORROW_FEE_BPS", uint256(10))),
            _bps(vm.envOr("EARN_FEE_BPS", uint256(10)))
        );
    }

    /// @notice The deploy settings from env: FEE_RECIPIENT and KEEPER_ADDRESS (required), MAX_PRICE_AGE
    /// (seconds, default 26 h), KEEPER_MAX_SLIPPAGE_BPS (default 100) and the fees.
    function configFromEnv() public view returns (Config memory c) {
        c.feeRecipient = vm.envOr("FEE_RECIPIENT", address(0));
        c.fees = feesFromEnv();
        c.keeper = vm.envOr("KEEPER_ADDRESS", address(0));
        c.maxPriceAge = _age(vm.envOr("MAX_PRICE_AGE", uint256(DEFAULT_MAX_PRICE_AGE)));
        c.keeperMaxSlippageBps =
            _keeperSlippage(vm.envOr("KEEPER_MAX_SLIPPAGE_BPS", uint256(DEFAULT_KEEPER_MAX_SLIPPAGE_BPS)));
    }

    /// @notice The checks run() makes on its settings, as a pure function so they are tested without env.
    function checkRunConfig(uint256 chainId, string memory confirmation, Config memory c) public pure {
        require(chainId == ROBINHOOD_CHAIN_ID, WRONG_CHAIN);
        require(
            keccak256(bytes(confirmation)) == keccak256(bytes(CONFIRMATION)),
            "Set CONFIRM_MAINNET=\"I understand this costs real money\" to deploy to Robinhood Chain"
        );
        require(c.feeRecipient != address(0), "Set FEE_RECIPIENT (the wallet that receives SaveEZ fees)");
        require(c.keeper != address(0), "Set KEEPER_ADDRESS (the SaveEZ keeper bot wallet)");
        require(c.keeper != c.feeRecipient, "KEEPER_ADDRESS must be its own wallet, not the fee recipient");
    }

    /// @notice The keeper is a dedicated hot key (delta audit D-C-08): never the deployer or the fee recipient.
    function checkRoles(address deployer, Config memory c) public pure {
        require(c.keeper != deployer, "KEEPER_ADDRESS must be its own wallet, not the deployer");
        require(c.keeper != c.feeRecipient, "KEEPER_ADDRESS must be its own wallet, not the fee recipient");
    }

    function run() external {
        require(block.chainid == ROBINHOOD_CHAIN_ID, WRONG_CHAIN);
        Config memory c = configFromEnv();
        checkRunConfig(block.chainid, vm.envOr("CONFIRM_MAINNET", string("")), c);

        // Signer: an encrypted keystore only (--account NAME --sender ADDRESS). No private key from env.
        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        require(deployer != DEFAULT_SENDER, "No deployer: pass --account NAME --sender ADDRESS");
        checkRoles(deployer, c);
        Deployed memory d = deploy(c);
        vm.stopBroadcast();

        string memory json = toJson(d, deployer, c);
        bool broadcasting =
            vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
        string memory path = broadcasting ? "deployments/robinhood.json" : "deployments/robinhood.dryrun.json";
        if (!vm.exists("deployments")) vm.createDir("deployments", true);
        vm.writeJson(json, path);

        console2.log(broadcasting ? "SaveEZ deployed to Robinhood Chain." : "DRY RUN ONLY: nothing was sent.");
        console2.log("Addresses saved to", path);
        console2.log("Payroll      ", address(d.payroll));
        console2.log("SipRouter    ", address(d.router));
        console2.log("PriceGuard   ", address(d.priceGuard));
        console2.log("VaultFactory ", address(d.factory));
        console2.log("SwapAdapter  ", address(d.swapAdapter));
        console2.log("GiftBox      ", address(d.giftBox));
        console2.log("SellRouter   ", address(d.sellRouter));
        console2.log("Keeper       ", c.keeper);
        console2.log("Keeper max slippage (bps)", uint256(c.keeperMaxSlippageBps));
        console2.log("Copy everything between the lines into web/lib/deployments/robinhood.json:");
        console2.log("-----BEGIN web/lib/deployments/robinhood.json-----");
        console2.log(json);
        console2.log("-----END web/lib/deployments/robinhood.json-----");
    }

    /// @notice Checks every asset, market, oracle, feed and pool on chain, then deploys. No env, no files, no
    /// broadcast of its own (run() wraps it), so the fork tests call it directly.
    function deploy(Config memory c) public returns (Deployed memory d) {
        require(block.chainid == ROBINHOOD_CHAIN_ID, WRONG_CHAIN);
        require(c.feeRecipient != address(0), "fee recipient required");
        require(c.keeper != address(0), "keeper required");
        require(c.keeper != c.feeRecipient, "keeper must not be the fee recipient");
        require(
            c.fees.sipFeeBps <= MAX_FEE_BPS && c.fees.borrowFeeBps <= MAX_FEE_BPS && c.fees.earnFeeBps <= MAX_FEE_BPS,
            "fee above 20 bps"
        );
        _age(c.maxPriceAge);
        _keeperSlippage(c.keeperMaxSlippageBps);
        checkInfra();
        checkYieldVault(address(YIELD_VAULT));

        AssetCfg[] memory cfg = assetList();
        uint256 n = cfg.length;
        address[] memory tokens = new address[](n);
        address[] memory feeds = new address[](n);
        uint24[] memory fees = new uint24[](n);
        d.lendingAdapters = new address[](n);
        d.maxPriceAges = new uint32[](n);

        for (uint256 i; i < n; ++i) {
            tokens[i] = cfg[i].token;
            feeds[i] = cfg[i].feed;
            fees[i] = cfg[i].fee;
            d.maxPriceAges[i] = c.maxPriceAge;
            for (uint256 j; j < i; ++j) {
                require(tokens[j] != tokens[i], string.concat(cfg[i].symbol, ": token listed twice"));
                require(feeds[j] != feeds[i], string.concat(cfg[i].symbol, ": feed listed twice"));
            }
            checkToken(cfg[i]);
            checkFeedBinding(cfg[i]);
            checkPool(cfg[i]);
            if (cfg[i].marketId == bytes32(0)) continue;
            MarketParams memory p = checkMarket(cfg[i]);
            // Reverts MarketNotCreated if the id is unknown to Morpho.
            d.lendingAdapters[i] = address(new MorphoLendingAdapter(MORPHO, p));
        }

        d.priceAdapter = new ChainlinkPriceAdapter(tokens, feeds);
        d.priceGuard = new PriceGuard(
            IPriceAdapter(address(d.priceAdapter)),
            IERC20Metadata(address(USDG)),
            tokens,
            d.maxPriceAges,
            fees,
            SEQUENCER_UPTIME_FEED
        );
        // The adapter derives every pool from the canonical factory itself; it must match the checked list.
        d.swapAdapter = new UniswapV3SwapAdapter(USDG, UNISWAP_V3_FACTORY, tokens, fees);
        for (uint256 i; i < n; ++i) {
            string memory s = cfg[i].symbol;
            require(d.swapAdapter.poolOf(tokens[i]) == cfg[i].pool, string.concat(s, ": adapter pool mismatch"));
            // The guard's floor allows for exactly the fee of the pool the adapter swaps in (D-C-07).
            require(
                d.priceGuard.poolFeeOf(tokens[i]) == d.swapAdapter.feeOf(tokens[i]), string.concat(s, ": pool fee mismatch")
            );
            // Every Robinhood token carries the corporate-action flag; the guard must honour it (D-C-01).
            require(d.priceGuard.hasOraclePauseFlag(tokens[i]), string.concat(s, ": token has no oraclePaused()"));
        }
        d.yieldAdapter = new ERC4626YieldAdapter(YIELD_VAULT);
        d.factory = new VaultFactory(
            tokens, d.lendingAdapters, address(d.yieldAdapter), c.feeRecipient, c.fees.borrowFeeBps, c.fees.earnFeeBps
        );
        d.payroll =
            new Payroll(USDG, d.factory, d.swapAdapter, c.feeRecipient, c.fees.sipFeeBps, MIN_SCHEDULE_INTERVAL, d.priceGuard);
        d.router = new SipRouter(
            USDG, d.factory, d.swapAdapter, d.priceGuard, c.feeRecipient, c.fees.sipFeeBps, c.keeper, c.keeperMaxSlippageBps
        );
        // Only the recipient can open a gift, with their own slippage, under the same guard as recurring buys.
        d.giftBox = new GiftBox(USDG, d.factory, d.swapAdapter, d.priceGuard);
        // Sales go through the same checked pools and the same guard (price age, oraclePaused, pool fee), and the
        // keeper's fills are capped like its recurring buys.
        d.sellRouter = new SellRouter(
            USDG, d.factory, ISellAdapter(address(d.swapAdapter)), d.priceGuard, c.keeper, c.keeperMaxSlippageBps
        );
        require(
            address(d.sellRouter.sellAdapter()) == address(d.swapAdapter) && d.sellRouter.priceGuard() == d.priceGuard
                && d.sellRouter.factory() == d.factory && address(d.sellRouter.usdc()) == address(USDG),
            "SellRouter wiring mismatch"
        );
        require(
            d.sellRouter.keeper() == d.router.keeper()
                && d.sellRouter.keeperMaxSlippageBps() == d.router.keeperMaxSlippageBps(),
            "SellRouter keeper settings differ from SipRouter"
        );
    }

    // ------------------------------------------------------------------ provenance checks (audit L-07)

    /// @notice The fixed infrastructure exists and is what SaveEZ expects.
    function checkInfra() public view {
        require(address(USDG).code.length > 0, "USDG has no code");
        require(IERC20Metadata(address(USDG)).decimals() == 6, "USDG must have 6 decimals");
        require(keccak256(bytes(IERC20Metadata(address(USDG)).symbol())) == keccak256("USDG"), "USDG symbol mismatch");
        require(address(MORPHO).code.length > 0, "Morpho has no code");
        require(IMorphoIrmCheck(address(MORPHO)).isIrmEnabled(IRM), "IRM not enabled at Morpho");
        require(UNISWAP_V3_FACTORY.code.length > 0, "Uniswap v3 factory has no code");
        require(MORPHO_ORACLE_FACTORY.code.length > 0, "Morpho oracle factory has no code");
        require(
            keccak256(bytes(IFeedLike(USDG_USD_FEED).description())) == keccak256("USDG / USD")
                && IFeedLike(USDG_USD_FEED).decimals() == FEED_DECIMALS,
            "USDG / USD feed mismatch"
        );
    }

    /// @notice The yield vault is an ERC-4626 vault for USDG that answers the standard views.
    function checkYieldVault(address vault) public view {
        require(vault.code.length > 0, "yield vault has no code");
        IERC4626 v = IERC4626(vault);
        require(v.asset() == address(USDG), "yield vault must take USDG");
        require(v.totalAssets() > 0, "yield vault is empty");
        require(v.previewDeposit(1e6) > 0 && v.convertToAssets(v.convertToShares(1e6)) > 0, "yield vault: bad ERC-4626 views");
        // No maxDeposit check: Morpho Vault V2 always returns 0 from maxDeposit/maxWithdraw (by design, since
        // gates and adapters make the limit unknowable); the fork test proves a real deposit and exit.
    }

    /// @notice The token is a genuine Robinhood stock token (delta audit D-C-04): the exact Robinhood beacon-proxy
    /// code, the Robinhood registry in its EIP-1967 beacon slot, and a minted supply. Anyone can deploy a look-alike
    /// ERC-20 with the same symbol; it fails the code and beacon checks. A byte-for-byte clone of the proxy on the
    /// same beacon passes those two, but minting is gated by Robinhood's registry roles, so its supply stays 0
    /// (and checkPool then finds no in-range liquidity for it either).
    function checkToken(AssetCfg memory a) public view {
        require(a.token.codehash == ROBINHOOD_TOKEN_CODEHASH, string.concat(a.symbol, ": token is not a Robinhood stock token"));
        require(
            address(uint160(uint256(vm.load(a.token, BEACON_SLOT)))) == STOCK_TOKEN_REGISTRY,
            string.concat(a.symbol, ": token beacon is not the Robinhood registry")
        );
        require(IERC20(a.token).totalSupply() > 0, string.concat(a.symbol, ": token has no supply"));
    }

    /// @notice The feed is a Chainlink proxy operated by Chainlink (the exact proxy code and owner of the USDG / USD
    /// feed) and belongs to the token: exact description, 8 decimals, a positive answer updated within 4 days; the
    /// token has the expected symbol and 18 decimals.
    function checkFeedBinding(AssetCfg memory a) public view {
        require(
            keccak256(bytes(IFeedLike(a.feed).description())) == keccak256(bytes(a.feedDescription)),
            string.concat(a.symbol, ": feed description is not ", a.feedDescription)
        );
        require(
            a.feed.codehash == CHAINLINK_PROXY_CODEHASH && _ownerOf(a.feed) == CHAINLINK_FEED_OWNER,
            string.concat(a.symbol, ": feed is not a Chainlink-operated proxy")
        );
        require(IFeedLike(a.feed).decimals() == FEED_DECIMALS, string.concat(a.symbol, ": feed must have 8 decimals"));
        (, int256 answer,, uint256 updatedAt,) = IFeedLike(a.feed).latestRoundData();
        require(answer > 0, string.concat(a.symbol, ": feed has no price"));
        require(
            updatedAt + MAX_FEED_AGE_AT_DEPLOY >= block.timestamp, string.concat(a.symbol, ": feed not updated for 4 days")
        );
        require(
            keccak256(bytes(IERC20Metadata(a.token).symbol())) == keccak256(bytes(a.symbol)),
            string.concat(a.symbol, ": token symbol mismatch")
        );
        require(IERC20Metadata(a.token).decimals() == TOKEN_DECIMALS, string.concat(a.symbol, ": token decimals mismatch"));
    }

    /// @notice The pool is the canonical Uniswap v3 factory's TOKEN/USDG pool at this fee tier, holds at least
    /// MIN_POOL_USDG and has enough in-range liquidity that MIN_POOL_DEPTH_USDG moves its price by at most ~2%.
    function checkPool(AssetCfg memory a) public view {
        require(
            IV3FactoryLike(UNISWAP_V3_FACTORY).getPool(a.token, address(USDG), a.fee) == a.pool,
            string.concat(a.symbol, ": pool not registered in the Uniswap v3 factory")
        );
        IV3PoolLike pool = IV3PoolLike(a.pool);
        address t0 = pool.token0();
        address t1 = pool.token1();
        require(
            (t0 == a.token && t1 == address(USDG)) || (t0 == address(USDG) && t1 == a.token),
            string.concat(a.symbol, ": pool is not TOKEN/USDG")
        );
        require(pool.fee() == a.fee, string.concat(a.symbol, ": pool fee mismatch"));
        require(pool.liquidity() > 0, string.concat(a.symbol, ": pool has no liquidity in range"));
        require(USDG.balanceOf(a.pool) >= MIN_POOL_USDG, string.concat(a.symbol, ": pool holds under 10,000 USDG"));
        require(poolDepthUsdg(a.pool) >= MIN_POOL_DEPTH_USDG, string.concat(a.symbol, ": pool too thin in range"));
    }

    /// @notice USDG (6 decimals) that moves the pool's price by about 2% (1% in sqrt price) using only the liquidity
    /// in range now: L * sqrt(USDG units per token unit) / 100. For a pool with USDG as token1 sqrt(P) is
    /// sqrtPriceX96 / 2^96; with USDG as token0 it is the inverse.
    function poolDepthUsdg(address pool) public view returns (uint256) {
        IV3PoolLike p = IV3PoolLike(pool);
        (uint160 sqrtPriceX96,,,,,,) = p.slot0();
        if (sqrtPriceX96 == 0) return 0;
        uint256 sqrtUsdgPerTokenX96 = p.token1() == address(USDG) ? sqrtPriceX96 : (uint256(1) << 192) / sqrtPriceX96;
        return Math.mulDiv(p.liquidity(), sqrtUsdgPerTokenX96, uint256(100) << 96);
    }

    /// @dev owner() of a feed proxy, or address(0) when it has none.
    function _ownerOf(address feed) internal view returns (address) {
        (bool ok, bytes memory ret) = feed.staticcall(abi.encodeCall(IFeedLike.owner, ()));
        return ok && ret.length == 32 ? abi.decode(ret, (address)) : address(0);
    }

    /// @notice The market lends USDG against this token at the expected LLTV and IRM, holds at least 10k USDG,
    /// and its oracle reads the same feed SaveEZ uses and agrees with it within 0.5% (MAX_ORACLE_GAP_BPS).
    function checkMarket(AssetCfg memory a) public view returns (MarketParams memory p) {
        (p.loanToken, p.collateralToken, p.oracle, p.irm, p.lltv) = MORPHO.idToMarketParams(a.marketId);
        require(p.loanToken == address(USDG), string.concat(a.symbol, ": market must lend USDG"));
        require(p.collateralToken == a.token, string.concat(a.symbol, ": wrong market collateral"));
        require(p.lltv == a.lltv, string.concat(a.symbol, ": unexpected LLTV"));
        require(p.irm == IRM, string.concat(a.symbol, ": unexpected interest rate model"));
        require(p.oracle == a.oracle, string.concat(a.symbol, ": unexpected market oracle"));
        (uint128 supplied,,,,,) = MORPHO.market(a.marketId);
        require(supplied >= MIN_MARKET_SUPPLY, string.concat(a.symbol, ": market has under 10,000 USDG supplied"));

        uint256 scale;
        if (a.oracleKind == OracleKind.MorphoChainlinkV2) {
            require(
                IMorphoOracleFactoryLike(MORPHO_ORACLE_FACTORY).isMorphoChainlinkOracleV2(p.oracle),
                string.concat(a.symbol, ": oracle not from Morpho's oracle factory")
            );
            IMorphoChainlinkOracleV2Like o = IMorphoChainlinkOracleV2Like(p.oracle);
            require(sameFeed(o.BASE_FEED_1(), a.feed), string.concat(a.symbol, ": market oracle reads another feed"));
            require(
                o.BASE_VAULT() == address(0) && o.BASE_FEED_2() == address(0) && o.QUOTE_VAULT() == address(0)
                    && o.QUOTE_FEED_2() == address(0),
                string.concat(a.symbol, ": unexpected oracle shape")
            );
            address quote = o.QUOTE_FEED_1();
            require(
                quote == address(0) || sameFeed(quote, USDG_USD_FEED), string.concat(a.symbol, ": unexpected quote feed")
            );
            scale = o.SCALE_FACTOR();
            require(scale == _expectedScale(quote != address(0)), string.concat(a.symbol, ": unexpected oracle scale"));
        } else if (a.oracleKind == OracleKind.Custom) {
            require(p.oracle.codehash == a.oracleCodeHash, string.concat(a.symbol, ": custom oracle code changed"));
            ICustomOracleLike o = ICustomOracleLike(p.oracle);
            require(o.token() == a.token, string.concat(a.symbol, ": custom oracle prices another token"));
            require(sameFeed(o.baseFeed(), a.feed), string.concat(a.symbol, ": market oracle reads another feed"));
            require(sameFeed(o.quoteFeed(), USDG_USD_FEED), string.concat(a.symbol, ": unexpected quote feed"));
            require(o.SCALE_FACTOR() == _expectedScale(true), string.concat(a.symbol, ": unexpected oracle scale"));
        } else {
            revert(string.concat(a.symbol, ": market without an oracle kind"));
        }

        // Morpho price (USDG units per token unit, 1e36 scale) vs the feed SaveEZ shows (USDG = 1 USD).
        (, int256 answer,,,) = IFeedLike(a.feed).latestRoundData();
        uint256 fromFeed = uint256(answer) * 10 ** (36 + 6 - TOKEN_DECIMALS - FEED_DECIMALS);
        uint256 fromOracle = IMorphoOracle(p.oracle).price();
        uint256 gap = fromOracle > fromFeed ? fromOracle - fromFeed : fromFeed - fromOracle;
        require(
            gap * 10_000 <= fromFeed * MAX_ORACLE_GAP_BPS,
            string.concat(a.symbol, ": market oracle price is more than 0.5% off the feed")
        );
    }

    /// @notice `feed` is `ref` itself, or another proxy of the very same Chainlink aggregator (for example the
    /// SVR proxy) with the same description and decimals.
    function sameFeed(address feed, address ref) public view returns (bool) {
        if (feed == ref) return true;
        if (feed.code.length == 0) return false;
        (bool okA, bytes memory aggA) = feed.staticcall(abi.encodeCall(IFeedLike.aggregator, ()));
        (bool okB, bytes memory aggB) = ref.staticcall(abi.encodeCall(IFeedLike.aggregator, ()));
        if (!okA || !okB || aggA.length != 32 || keccak256(aggA) != keccak256(aggB)) return false;
        if (abi.decode(aggA, (address)) == address(0)) return false;
        return keccak256(bytes(IFeedLike(feed).description())) == keccak256(bytes(IFeedLike(ref).description()))
            && IFeedLike(feed).decimals() == IFeedLike(ref).decimals();
    }

    /// @dev Morpho oracle scale for an 8-decimal token feed, 18-decimal token and 6-decimal USDG, optionally
    /// divided by the 8-decimal USDG / USD feed.
    function _expectedScale(bool withQuoteFeed) internal pure returns (uint256) {
        return 10 ** (36 + 6 + (withQuoteFeed ? FEED_DECIMALS : 0) - TOKEN_DECIMALS - FEED_DECIMALS);
    }

    /// @notice The deployment record for deployments/robinhood.json and web/lib/deployments/robinhood.json.
    function toJson(Deployed memory d, address deployer, Config memory c) public returns (string memory json) {
        AssetCfg[] memory cfg = assetList();
        string memory k = "saveez-robinhood";
        string[] memory symbols = new string[](cfg.length);
        for (uint256 i; i < cfg.length; ++i) {
            symbols[i] = cfg[i].symbol;
        }
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "deployer", deployer);
        vm.serializeAddress(k, "feeRecipient", c.feeRecipient);
        vm.serializeAddress(k, "keeper", c.keeper);
        vm.serializeUint(k, "sipFeeBps", c.fees.sipFeeBps);
        vm.serializeUint(k, "borrowFeeBps", c.fees.borrowFeeBps);
        vm.serializeUint(k, "earnFeeBps", c.fees.earnFeeBps);
        vm.serializeUint(k, "minScheduleInterval", MIN_SCHEDULE_INTERVAL);
        vm.serializeUint(k, "maxPriceAge", c.maxPriceAge);
        vm.serializeAddress(k, "sequencerUptimeFeed", SEQUENCER_UPTIME_FEED);
        vm.serializeAddress(k, "uniswapV3Factory", UNISWAP_V3_FACTORY);
        vm.serializeAddress(k, "morphoOracleFactory", MORPHO_ORACLE_FACTORY);
        vm.serializeAddress(k, "usdg", address(USDG));
        // Same address as usdg: the key older app code reads for the cash token.
        vm.serializeAddress(k, "usdc", address(USDG));
        vm.serializeAddress(k, "usdgFeed", USDG_USD_FEED);
        vm.serializeAddress(k, "morpho", address(MORPHO));
        vm.serializeAddress(k, "morphoIrm", IRM);
        vm.serializeAddress(k, "yieldVault", address(YIELD_VAULT));
        vm.serializeAddress(k, "stockTokenRegistry", STOCK_TOKEN_REGISTRY);
        vm.serializeAddress(k, "weth", WETH);
        vm.serializeAddress(k, "swapRouter02", SWAP_ROUTER_02);
        vm.serializeAddress(k, "quoterV2", QUOTER_V2);
        vm.serializeAddress(k, "permit2", PERMIT2);
        vm.serializeAddress(k, "multicall3", MULTICALL3);
        vm.serializeAddress(k, "payroll", address(d.payroll));
        vm.serializeAddress(k, "sipRouter", address(d.router));
        vm.serializeAddress(k, "priceGuard", address(d.priceGuard));
        vm.serializeAddress(k, "vaultFactory", address(d.factory));
        vm.serializeAddress(k, "vaultImplementation", d.factory.implementation());
        vm.serializeAddress(k, "priceAdapter", address(d.priceAdapter));
        vm.serializeAddress(k, "swapAdapter", address(d.swapAdapter));
        vm.serializeAddress(k, "giftBox", address(d.giftBox));
        vm.serializeAddress(k, "sellRouter", address(d.sellRouter));
        vm.serializeString(k, "assetSymbols", symbols);
        for (uint256 i; i < cfg.length; ++i) {
            string memory s = cfg[i].symbol;
            vm.serializeAddress(k, s, cfg[i].token);
            vm.serializeAddress(k, string.concat(s, "Feed"), cfg[i].feed);
            vm.serializeAddress(k, string.concat(s, "Pool"), cfg[i].pool);
            vm.serializeUint(k, string.concat(s, "PoolFee"), cfg[i].fee);
            vm.serializeAddress(k, string.concat(s, "Oracle"), cfg[i].oracle);
            vm.serializeAddress(k, string.concat(s, "LendingAdapter"), d.lendingAdapters[i]);
            vm.serializeBytes32(k, string.concat(s, "MarketId"), cfg[i].marketId);
            vm.serializeUint(k, string.concat(s, "Lltv"), cfg[i].lltv);
            vm.serializeUint(k, string.concat(s, "MaxPriceAge"), d.maxPriceAges[i]);
        }
        json = vm.serializeAddress(k, "yieldAdapter", address(d.yieldAdapter));
    }

    /// @notice A fee read from env: refused above 20 bps before it is narrowed to uint16 (no silent wrap).
    function bps(uint256 v) public pure returns (uint16) {
        return _bps(v);
    }

    /// @notice A price age read from env: refused outside 10 minutes to 26 hours before it is narrowed.
    function priceAge(uint256 v) public pure returns (uint32) {
        return _age(v);
    }

    /// @notice A keeper slippage cap read from env: refused outside 25 to 300 bps before it is narrowed.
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

    function _asset(
        string memory symbol,
        address token,
        address feed,
        string memory feedDescription,
        address pool,
        uint24 fee
    ) internal pure returns (AssetCfg memory a) {
        a.symbol = symbol;
        a.token = token;
        a.feed = feed;
        a.feedDescription = feedDescription;
        a.pool = pool;
        a.fee = fee;
    }

    function _market(AssetCfg memory a, bytes32 id, uint256 lltv, address oracle, OracleKind kind, bytes32 codeHash)
        internal
        pure
    {
        a.marketId = id;
        a.lltv = lltv;
        a.oracle = oracle;
        a.oracleKind = kind;
        a.oracleCodeHash = codeHash;
    }
}
