// Opt-in, read-only integration check. Each sample has one swap in this
// pool, so both vault deltas can be compared with the decoded Traded event.
import test from "node:test";
import assert from "node:assert/strict";
import {tokens,decodeSwaps} from "../previews/candles.js";

const samples={
  JUP:"5cHPn1jCmmiFKzsdSodtCFHViMnJnz3Y9fFhJZHzPyreigCWrgoaMCw9Za4nks7MMJvMsTaKMx1633CKGQxDD7gW",
  BONK:"5eRjEbQue64xxQzJUfqBLByyFZbBBmyBbxVavQLPpNLjz18gew1Y3E1iGknHcQ6jdznzhGbCCPWqpU1X1LEcgpUh",
  PYTH:"3GcmQJjsVFo7cpnxuPiU1CLx3NhvZMbF4u4ya4huzGpb2t16s9XDnS9qMWrcCW9RC37BCgFeUpxtizS3QgLpQPUo"
};
const usdc="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function delta(meta,pool,mint,decimals) {
  const before=meta.preTokenBalances.find(b=>b.owner===pool && b.mint===mint);
  assert.ok(before,"Missing pool balance for "+mint);
  const after=meta.postTokenBalances.find(b=>b.accountIndex===before.accountIndex);
  assert.equal(after?.owner,pool);
  assert.equal(after.mint,mint);
  assert.equal(before.uiTokenAmount.decimals,decimals);
  assert.equal(after.uiTokenAmount.decimals,decimals);
  return BigInt(after.uiTokenAmount.amount)-BigInt(before.uiTokenAmount.amount);
}

for (const token of tokens) {
  test(token.sym+" / USDC · Solana mainnet event matches both pool vaults",async()=>{
    const signature=samples[token.sym];
    const response=await fetch("https://solana-rpc.publicnode.com/",{
      method:"POST",credentials:"omit",headers:{"Content-Type":"application/json"},
      signal:AbortSignal.timeout(15000),
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getTransaction",
        params:[signature,{encoding:"jsonParsed",commitment:"confirmed",maxSupportedTransactionVersion:1}]})
    });
    assert.ok(response.ok,"Solana RPC HTTP "+response.status);
    const {result,error}=await response.json();
    assert.ok(result,error?.message??"RPC did not return the archived transaction");
    assert.equal(result.transaction.signatures[0],signature);
    assert.equal(result.meta.err,null);
    const swaps=decodeSwaps(token,{err:result.meta.err,logs:result.meta.logMessages});
    assert.equal(swaps.length,1);
    const [swap]=swaps;
    const base=delta(result.meta,token.pool,token.mint,token.decimals);
    const quote=delta(result.meta,token.pool,usdc,6);
    assert.ok(base*quote<0n,"Vault balances must move in opposite directions");
    assert.equal(swap.side,base>0n?"sell":"buy");
    assert.equal(swap.amount,Math.abs(Number(base))/10**token.decimals);
    assert.equal(swap.volume,Math.abs(Number(quote))/1e6);
    assert.equal(swap.price,swap.volume/swap.amount);
  });
}
