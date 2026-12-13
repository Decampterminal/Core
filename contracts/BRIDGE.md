# 충전 정산 작업자

일반 채팅과 별개의 운영자 프로세스에서 실행한다. 이 코드는 메인넷 전송을 검증한 릴리스가 아니다. 현재 Move 금고의 준비금은 영구 동결되므로 실제 자금을 투입하지 않는다.

```js
import {openBridge} from "./runtime/bridge.mjs"
const bridge = openBridge({
  database: "bridge.sqlite", policy, limits, connection, client,
  authorizeSolana, signSolana, signSui, lookupSettlement, lookupLock
})
try {
  const status = await bridge.advance({txSignature, instructionIndex})
  console.log(status.phase)
} finally {
  bridge.close()
}
```

- Node 24에서 contracts 폴더의 잠금 파일로 의존성을 설치한다. 테스트는 `node --test tests/bridge.test.mjs`로 실행한다.
- `policy`는 발급 검증과 같은 정책을 사용한다. `connection`은 Solana Connection이고 `client`는 Sui Core API 지원 클라이언트다. 두 네트워크 식별자를 확인한다. 기본 입금 검증은 `observeCharge`를 호출한다. 테스트에서만 검증 함수와 Mayan SDK를 대체한다.
- `limits.swapper`는 지정된 SPL 토큰 계정(ATA)의 소유 지갑, `operator`는 WAL 수령자이자 Move 금고 운영자다. `walVerifiedAddress`는 Mayan의 Sui WAL 토큰 검증 주소다. `maxInput`, `minWal`, `maxGas`, `maxLamports`는 각각 입력 토큰 최소 단위, WAL 최소 단위, MIST, lamport 기준 양의 bigint다. `maxSlippageBps`는 정수다. 이용자 승인 범위와 운영자 한도 중 더 엄격한 값을 적용한다.
- 같은 증명으로 `advance`를 호출할 때마다 한 단계씩 진행한다. 모든 작업자는 동일한 SQLite 원장을 공유해야 한다. 정산이 지연되면 호출 간격을 늘린다. 여러 기기의 독립 DB로 같은 계정을 처리하지 않는다.
- `ready`에서 Mayan SDK의 fetchQuote와 swapFromSolana를 사용한다. SWIFT, MCTP, FAST_MCTP 중 허용된 견적이 없으면 중단한다. 지갑의 `authorizeSolana(tx,bounds)`는 실제 명령 및 주소 조회 테이블을 해석하여 허용 프로그램, 승인 금액, 지정 수취인, 민트, 환불 대상, 최소 WAL, 전체 SOL 비용 상한을 확인한 경우에만 true를 반환해야 한다. 해석할 수 없는 명령은 거절한다. 이 검증과 서명은 운영자가 연결해야 하며 일괄 승인 함수는 사용하지 않는다. `signSolana(tx,bounds)`와 `signSui(bytes,context)`는 각각 서명된 거래와 직렬화된 Sui 서명 문자열을 반환하며 자체 전송은 금지한다.
- `sent`에서 신뢰할 수 있는 `lookupSettlement(job)`는 출발 서명과 목적지 트랜잭션 간 연결, 최종성, 실제 순수령량, 코인 소유자를 독립 검증한다. 대기 중에는 null, 성공하면 {finalized:true,signature,state:"settled",chainId,recipient,coinType,amount,coinId,digest}를 반환한다. 금액은 bigint다. 환불이 실제로 확정되면 {finalized:true,signature,state:"refunded",chainId,recipient,mint,amount}를 반환한다. 환불 상태는 운영자 환불 수령으로 끝나며 사용자 재송금은 포함하지 않는다.
- 검증된 WAL 코인에서 필요한 수량만 분리해 Move의 vault::lock을 호출한다. `locking`에서 `lookupLock(job)`은 확정된 Move 객체를 검증해 {finalized:true,digest,depositId,vaultId,chainId,coinType,wallet,lockedWal,id}를 반환하거나 대기 중이면 null을 반환한다. 여기서 digest는 lockDigest다. `locked`의 reserveId를 독립적인 발급 증명에 사용한다. 브리지 상태만으로는 크레딧을 발급하지 않는다.
- 전송 직전에 식별자를 기록한다. 전송 결과가 불명확하면 같은 식별자만 조회한다. 브로드캐스트 직전 프로세스가 중단되거나 거래가 실패한 경우 자동 재송금을 차단하므로 운영자 대조가 필요하다. 테스트는 SDK 전송과 체인 조회를 대체하며 실제 경로 유동성, 비용, 지갑, 네트워크를 확인하지 않는다.

[Mayan SDK](https://www.npmjs.com/package/@mayanfinance/swap-sdk) · [Mayan 브리지 구조](https://docs.mayan.finance/architecture/wh-swap)
