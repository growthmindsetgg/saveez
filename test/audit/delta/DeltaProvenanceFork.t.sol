// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {RobinhoodForkBase} from "../../fork/RobinhoodForkBase.sol";
import {FakeRowDeploy} from "../../fork/FakeRowDeploy.sol";
import {DeployRobinhood} from "../../../script/DeployRobinhood.s.sol";

interface IV3Factory {
    function createPool(address a, address b, uint24 fee) external returns (address);
}

interface IV3PoolMint {
    function initialize(uint160 sqrtPriceX96) external;
    function mint(address recipient, int24 tickLower, int24 tickUpper, uint128 amount, bytes calldata data)
        external
        returns (uint256, uint256);
    function token0() external view returns (address);
}

/// @dev Anyone can deploy this: same symbol and decimals as the real DELL token.
contract LookAlikeToken is ERC20 {
    constructor() ERC20("Fake Dell", "DELL") {
        _mint(msg.sender, 1e30);
    }
}

/// @dev Anyone can deploy this: same description and decimals as the real DELL feed.
contract LookAlikeFeed {
    function description() external pure returns (string memory) {
        return "Robinhood DELL-USD";
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function owner() external pure returns (address) {
        return 0xeE27D5Ae494300902D90454e8630A3F1C68c9C52; // claims Chainlink's owner; its code still differs
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, 314e8, block.timestamp, block.timestamp, 1);
    }
}

contract LiquidityAdder {
    function add(address pool, uint128 amount) external {
        IV3PoolMint(pool).mint(address(this), -887200, 887200, amount, "");
    }

    function uniswapV3MintCallback(uint256 owed0, uint256 owed1, bytes calldata) external {
        _pay(msg.sender, owed0, owed1);
    }

    address public tokenA;
    address public tokenB;

    function setTokens(address t0, address t1) external {
        tokenA = t0;
        tokenB = t1;
    }

    function _pay(address pool, uint256 owed0, uint256 owed1) internal {
        if (owed0 > 0) IERC20(tokenA).transfer(pool, owed0);
        if (owed1 > 0) IERC20(tokenB).transfer(pool, owed1);
    }
}

/// D-C-04 on the real chain (read-only fork, nothing is sent):
///   $env:FOUNDRY_PROFILE="fork"; forge test --match-path "test/audit/delta/*Fork*"; $env:FOUNDRY_PROFILE=$null
/// Before the fix, an invest-only row pointing at a look-alike token, a look-alike feed and a pool the attacker
/// created in the canonical factory passed every provenance check. FIXED (regression test): the token must be
/// the exact Robinhood beacon proxy with the Robinhood registry as its EIP-1967 beacon and a minted supply, the
/// feed must be a Chainlink-operated proxy, and the pool must be deep enough; `deploy()` itself refuses the row.
contract DeltaProvenanceFork is RobinhoodForkBase {
    bytes32 internal constant BEACON_SLOT = 0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50;
    address internal constant REGISTRY = 0xe10b6f6B275de231345c20D14Ab812db62151b00;
    address internal constant V3_FACTORY = 0x1f7d7550B1b028f7571E69A784071F0205FD2EfA;

    function test_D_C_04_fork_lookAlikeInvestOnlyAssetPassesProvenance() public {
        if (keccak256(bytes(vm.envOr("FOUNDRY_PROFILE", string("")))) != keccak256("fork")) {
            vm.skip(true);
            return;
        }
        _fork();
        uint256 dellIdx = _idx("DELL");
        DeployRobinhood.AssetCfg memory bad = cfg[dellIdx]; // a copy of the real DELL row
        address realToken = bad.token;
        address realFeed = bad.feed;

        // Attacker side: token, feed and a canonical-factory pool with a little liquidity.
        LiquidityAdder adder = new LiquidityAdder();
        LookAlikeToken fake = new LookAlikeToken();
        LookAlikeFeed fakeFeed = new LookAlikeFeed();
        address pool = IV3Factory(V3_FACTORY).createPool(address(fake), address(USDG), 10000);
        IV3PoolMint(pool).initialize(2 ** 96);
        address t0 = IV3PoolMint(pool).token0();
        adder.setTokens(t0, t0 == address(USDG) ? address(fake) : address(USDG));
        fake.transfer(address(adder), 1e24);
        _fund(address(adder), 1_000 * U);
        adder.add(pool, 1e6);

        // A script row that points at the look-alikes (typo, bad merge or tampered file).
        bad.token = address(fake);
        bad.feed = address(fakeFeed);
        bad.pool = pool;

        // Each check now refuses its part.
        vm.expectRevert(bytes("DELL: token is not a Robinhood stock token"));
        script.checkToken(bad);
        vm.expectRevert(bytes("DELL: feed is not a Chainlink-operated proxy"));
        script.checkFeedBinding(bad);
        vm.expectRevert(bytes("DELL: pool holds under 10,000 USDG"));
        script.checkPool(bad);

        // And deploy() itself refuses the tampered list before deploying anything.
        FakeRowDeploy tampered = new FakeRowDeploy();
        tampered.setFakeRow(dellIdx, address(fake), address(fakeFeed), pool);
        vm.expectRevert(bytes("DELL: token is not a Robinhood stock token"));
        tampered.deploy(_config(makeAddr("fees"), 15, makeAddr("keeper")));

        // A byte-for-byte clone of the Robinhood proxy on the same beacon passes the code and beacon checks but
        // has no supply (minting needs Robinhood's registry role), so it cannot be listed or seed a pool.
        address clone = makeAddr("proxy-clone");
        vm.etch(clone, realToken.code);
        vm.store(clone, BEACON_SLOT, bytes32(uint256(uint160(REGISTRY))));
        bad = cfg[dellIdx];
        bad.token = clone;
        vm.expectRevert(bytes("DELL: token has no supply"));
        script.checkToken(bad);
        _cloneCannotMint(clone, bad);
        // A copy of the Chainlink proxy code has no owner (ownership is two-step): refused.
        address feedClone = makeAddr("feed-clone");
        vm.etch(feedClone, realFeed.code);
        bad = cfg[dellIdx];
        bad.feed = feedClone;
        vm.expectRevert(); // reverts in description() (no aggregator) or in the operator check
        script.checkFeedBinding(bad);

        // The real row passes, and real Robinhood tokens use the registry as their EIP-1967 beacon.
        script.checkToken(cfg[dellIdx]);
        script.checkFeedBinding(cfg[dellIdx]);
        script.checkPool(cfg[dellIdx]);
        assertEq(address(uint160(uint256(vm.load(realToken, BEACON_SLOT)))), REGISTRY, "real token: registry beacon");
        assertEq(uint256(vm.load(address(fake), BEACON_SLOT)), 0, "look-alike: no beacon");
    }

    /// The clone's initializer is open to anyone, but minting is gated by Robinhood's registry role: a stranger who
    /// initialises it still cannot mint (either mint entry point), so its supply stays 0.
    function _cloneCannotMint(address clone, DeployRobinhood.AssetCfg memory row) internal {
        address stranger = makeAddr("stranger");
        vm.startPrank(stranger);
        (bool ok,) = clone.call(abi.encodeWithSelector(0x812eb8b2, uint256(1), bytes("Dell"), bytes("DELL")));
        assertTrue(ok, "anyone can initialise a fresh clone");
        (ok,) = clone.call(abi.encodeWithSelector(0x40c10f19, stranger, uint256(1e24)));
        assertFalse(ok, "mint(address,uint256) is role-gated");
        (ok,) = clone.call(abi.encodeWithSelector(0x06dd0419, stranger, uint256(1e24)));
        assertFalse(ok, "the other mint entry point is role-gated too");
        vm.stopPrank();
        assertEq(IERC20(clone).totalSupply(), 0, "the clone still has no supply");
        vm.expectRevert(bytes("DELL: token has no supply"));
        script.checkToken(row);
    }
}
