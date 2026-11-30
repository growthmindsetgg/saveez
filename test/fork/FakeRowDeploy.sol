// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {DeployRobinhood} from "../../script/DeployRobinhood.s.sol";

/// @notice TEST ONLY. The real deploy script with one asset row replaced (a typo, a bad merge or a tampered
/// file), so a fork test can prove `deploy()` itself refuses it (delta audit D-C-04).
contract FakeRowDeploy is DeployRobinhood {
    bool internal swapped;
    uint256 internal row;
    address internal fakeToken;
    address internal fakeFeed;
    address internal fakePool;

    function setFakeRow(uint256 index, address token, address feed, address pool) external {
        swapped = true;
        row = index;
        fakeToken = token;
        fakeFeed = feed;
        fakePool = pool;
    }

    function assetList() public view override returns (AssetCfg[] memory a) {
        a = super.assetList();
        if (!swapped) return a;
        a[row].token = fakeToken;
        a[row].feed = fakeFeed;
        a[row].pool = fakePool;
    }
}
