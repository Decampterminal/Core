# Walrus 공개 채팅 보관

Node.js 24에서 프로젝트 루트와 `contracts` 양쪽의 의존성을 설치한다. 테스트는 `contracts`에서 `node --test tests/archive.test.mjs tests/walrus.test.mjs`로 실행한다. 로컬 HTTP 서버와 실제 RS2 인코더를 사용하며 외부 저장 비용은 발생하지 않는다.

## 원장 연결

```js
import {SuiGrpcClient} from '@mysten/sui/grpc'
import {walrus as walrusExtension} from '@mysten/walrus'
import {walrus} from './runtime/walrus.mjs'
import {openArchive, rs2} from './runtime/archive.mjs'

const network = 'testnet'
const sui = new SuiGrpcClient({network, baseUrl: process.env.SUI_GRPC})
  .$extend(walrusExtension())
const client = sui.walrus
const {n_shards} = await client.stakingState()
const encodeBlobId = rs2(n_shards)
```

유료 방을 열기 전에 `ports.encodeBlobId`에 위 함수를 넣는다. 네트워크와 샤드 수는 원장 복구 시에도 동일해야 한다. 등록자는 독립적으로 확정한 1,000건 묶음의 서명과 등록비 영수증을 확인하고 `ledger.vault.register(certificate)`를 완료해야 한다. 임시 묶음이나 무료 채팅, 개인 기록을 업로드하지 않는다. 이 경로는 공개에 동의한 메시지를 평문으로 게시하므로 비밀이나 개인키를 넣지 않는다.

```js
const storage = walrus({
  publisher: process.env.WALRUS_PUBLISHER,
  aggregator: process.env.WALRUS_AGGREGATOR,
  token: process.env.WALRUS_TOKEN,
  epochs: 5, renewBefore: 1
})
const archive = openArchive({
  ledger, storage, client, database: 'archive.sqlite', network,
  minEpochs: policy.minEpochs
})
const controller = new AbortController()
process.once('SIGINT', () => controller.abort())
process.once('SIGTERM', () => controller.abort())
try {
  await archive.run({
    signal: controller.signal, intervalMs: 60000,
    onError: (error, number) => console.error(number, error.message)
  })
} finally {
  archive.close()
}
```

## 검증과 복구

- 신뢰할 수 있는 동일 네트워크의 HTTPS 기본 URL을 지정한다. 토큰은 게시자에게만 전달한다. 비용은 게시자에서 발생할 수 있어 게시자 측 사용 한도와 인증이 필요하다. 예시의 보관 기간과 주기는 운영 정책에 맞춰 설정한다.
- `store(number)`는 원장의 서명, 순서, 본문, 등록 해시와 RS2 blob ID를 다시 확인한다. [Walrus HTTP API](https://docs.wal.app/docs/http-api/storing-blobs)로 `permanent=true`를 지정해 업로드하고 원문을 다시 읽어 해시를 대조한다. `getVerifiedBlobStatus`로 삭제 불가 인증과 잔여 기간을 독립적으로 확인한 뒤에만 SQLite 영수증을 갱신한다.
- `sweep()`은 등록된 현재 묶음과 기한이 다가오는 기존 영수증, 처리 중인 작업을 확인한다. 만료 전 같은 원문을 다시 게시하는 방식으로 보관을 이어간다. `permanent`도 보관 기간이 만료된다. 갱신에는 실행 중인 작업자, 원본 원장과 별도 예산이 필요하며 Sui 객체 ID는 바뀔 수 있다.
- 요청 직전에 작업을 저장한다. 응답이 유실되거나 인증이 늦어지면 재시작 후 조회만 수행한다. 게시 실패가 확정된 경우 비용과 게시자 이력을 대조해 별도 조정이 필요하다. 자동 재결제는 하지 않는다. SQLite 파일은 원장과 함께 백업한다.
- `receipt(number)`는 내용 보관 확인용이다. 게시자와 금고의 등록 객체가 다를 수 있다. 금고의 Sui 등록 객체, 비용과 실행자 증명을 별도로 검증해야 하므로 이 작업자는 보상 지급이나 `vault.certify`를 호출하지 않는다.
