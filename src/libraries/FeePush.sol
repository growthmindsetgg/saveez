// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title FeePush
/// @notice Sends a fee without ever reverting the person's own action (audit L-02). If USDC refuses the
/// transfer (for example the fee wallet is blacklisted), the caller keeps the fee aside as "unpaid" and the
/// fixed fee recipient collects it later with claimFees(). Tolerates tokens that return nothing.
library FeePush {
    /// @return ok true when `amount` of `token` reached `to`
    function tryTransfer(IERC20 token, address to, uint256 amount) internal returns (bool ok) {
        (bool success, bytes memory ret) = address(token).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!success) return false;
        // No return data: fine for a real contract (non-standard tokens), never for an empty address.
        if (ret.length == 0) return address(token).code.length > 0;
        // Decode as a word (not bool) so a malformed return can never revert here.
        return ret.length >= 32 && abi.decode(ret, (uint256)) == 1;
    }
}
