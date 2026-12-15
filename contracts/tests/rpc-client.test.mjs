import test from "node:test";
import assert from "node:assert/strict";
import {Connection} from "@solana/web3.js";

// web3.js uses the browser client from the overridden jayson dependency.
// Check the wire format without a network connection or a wallet.
test("Solana RPC preserves request IDs and returns results and errors", async () => {
  const methods = [];
  const connection = new Connection("https://rpc.invalid", {
    fetch: async (_url, {body}) => {
      const {jsonrpc, method, id} = JSON.parse(body);
      assert.equal(jsonrpc, "2.0");
      assert.equal(typeof id, "string");
      methods.push(method);
      const response = method === "getVersion"
        ? {result: {"solana-core": "2.1.0"}}
        : {error: {code: -32000, message: "fixture unavailable"}};
      return Response.json({jsonrpc, id, ...response});
    }
  });
  assert.deepEqual(await connection.getVersion(), {"solana-core": "2.1.0"});
  await assert.rejects(connection.getBlockHeight(), /fixture unavailable/);
  assert.deepEqual(methods, ["getVersion", "getBlockHeight"]);
});
