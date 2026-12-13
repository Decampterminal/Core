// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

interface ILaunchToken {
    function name() external view returns (string memory);
    function symbol() external view returns (string memory);
    function totalSupply() external view returns (uint256);
    function decimals() external view returns (uint8);
    function balanceOf(address who) external view returns (uint256);
}

/// Constructor-only probe for an eth_call with no destination.
/// Returns the token state *inside* that simulation before it is discarded.
contract Probe {
    constructor(address factory, bytes memory data, address manager) {
        (bool ok, bytes memory out) = factory.call(data);
        if (!ok) assembly { revert(add(out, 32), mload(out)) }
        (ILaunchToken token, bytes32 pool) = abi.decode(out, (ILaunchToken, bytes32));
        bytes memory result = abi.encode(
            address(token), pool, token.name(), token.symbol(), token.totalSupply(),
            token.decimals(), token.balanceOf(address(this)), token.balanceOf(manager),
            token.balanceOf(address(0xdead)), token.balanceOf(address(0)), token.balanceOf(factory)
        );
        assembly { return(add(result, 32), mload(result)) }
    }
}
