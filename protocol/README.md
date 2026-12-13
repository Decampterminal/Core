# Afterbell 서버리스 채팅 프로토콜 초안

**한 방에서 대화하고 각자 필요한 화면을 조립합니다.** 앱이 지갑 로그인, 서명, 간편 충전, 보관과 검증을 맡습니다. 위젯은 사용자가 고른 시세와 시간을 읽고 내용을 표시합니다. 위젯의 설치나 삭제가 채팅 기록과 결제 권한을 바꿀 수 없습니다.

| 구분 | 현재 제공 범위 |
| --- | --- |
| 0.6.6 설치판 | 무료 전체 채팅, 로컬 서명 키와 SQLite, 직접 동기화, 시세·차트, 기본 및 사용자 위젯 |
| 이 폴더의 유료 프로토콜 모델 | Solana 지갑 로그인과 메시지 서명, WAL 준비금 검증 후 크레딧 발급, 충전·저장비·보상 중복 결제 방지, 메시지별 전송권 배정과 서명 대기열, 재전송 중복 차감 방지, 업로드 전 삭제와 사용량 유지, SQLite 복구, 1,000건 단위 정산과 조회 |
| 배포 전 필요한 작업 | Solana 프로그램과 Sui Move 계약, 양 체인 간 검증·스왑, 합의 및 임시 저장 노드, Walrus 인코더와 실제 저장 검증 |

**실자금과 연결되지 않습니다.** 997건, 128크레딧, 모의 충전은 브라우저 시안에만 있습니다. 유료 프로토콜은 독립된 방 식별자와 0건, 0크레딧에서 시작합니다. 기존 개인 기록을 공개 방으로 자동 업로드하지 않습니다.

[체인 연동 개발본과 검증 범위](../contracts/README.md)는 별도 모듈에서 관리합니다.

## 크레딧 발급과 차감 규칙

프로젝트 루트에서 Node.js 24로 `npm run demo:credits`를 실행하면 가상 입금부터 잔액 소진까지 지갑 한 개의 원장을 표로 확인할 수 있습니다. 예제는 임시 SQLite 파일과 테스트용 키를 사용하고 종료할 때 파일을 지웁니다. 실제 토큰 가격과 WAL 요율은 미정입니다.

| 단계 | 확정 잔액의 변화 | 전송권 처리 |
| --- | ---: | --- |
| 견적, 발급 미리보기 | 0 | 전송권을 만들거나 WAL을 배정하지 않습니다. |
| 입금 미확정, 단가로 나눈 나머지 발생, WAL 준비금 부족 | 0 | 발급을 거절합니다. |
| 입금과 WAL 정산·잠금이 검증된 첫 충전 | +발급량 | 순입금량을 단가로 나눈 수만큼 해당 지갑에 발급합니다. |
| 같은 입금을 같은 증명으로 재처리 | 0 | 이전 영수증을 반환합니다. 소진된 번호는 그대로 둡니다. |
| 초안 예약, 서명 후 확정 대기 | 0 | 새 글에 쓸 수 있는 전송권이 1개 줄어듭니다. 서명 전 취소하면 예약이 풀립니다. |
| 서명·본문·보관·순서 증명을 검증하고 새 글 확정 | −1 | 지갑에 속한 고유 전송권 한 개를 소진합니다. |
| 같은 작성 요청 재전송 | 0 | 원본 메시지 ID를 돌려줍니다. 같은 요청 번호로 본문을 바꾸면 거절합니다. |
| 작성자가 업로드 등록 전에 삭제 | 0 | 삭제 수만 늘어납니다. 사용량은 유지되고 환급은 없습니다. |

`ledger.creditRules`에서 발급 단가, 개당 WAL 준비금, 전송·삭제 비용과 환급량을 확인합니다. 금액과 수량은 `bigint`로 관리하며 토큰과 WAL은 각각 최소 단위를 사용합니다. `ledger.quoteCredits(netTokens)`는 순입금량에서 발급량 `quantity`와 필요한 준비금 `requiredWal`을 계산합니다. `ledger.previewActivation(receiptProof, fundingProof)`은 입금과 WAL 증명을 확인해 이미 처리한 입금인지, 예상 증감량 `delta`와 처리 후 잔액 `balanceAfter`가 얼마인지 반환합니다. `activate`는 발급 시 증명을 다시 검증합니다.

`ledger.creditStatus(wallet)`에서 확정 잔액은 `balance = charged - used`이고, 새 글에 바로 쓸 수 있는 수량은 `available = balance - reserved - queued`입니다. `reserved`는 서명 전 예약, `queued`는 서명 후 확정 대기 수량입니다. 이 두 값은 현재 기기의 전송 대기열을 기준으로 계산합니다. `canPost`는 전송권이 남았는지만 표시합니다. 네트워크 연결과 다른 기기의 예약은 별도로 확인해야 합니다. SQLite를 사용하면 발급이나 전송 기록의 저장이 성공한 뒤에만 집계를 갱신합니다.

## 중복 결제 방지

Node.js 24에서 `npm run demo:payments`를 실행하면 임시 SQLite 원장에서 같은 충전 요청 10건, 1,000건 묶음 재등록, 보상 지급 직후 응답 유실과 두 번의 재시작을 재현합니다. 예제는 가상 입금과 영수증만 사용합니다.

| 대상 | 같은 작업을 판별하는 기준 | 재시도 처리 |
| --- | --- | --- |
| 사용자 충전 | 네트워크, 결제 프로그램, 결제 지갑 `payer`, 요청 번호 `requestId` | 결제 함수를 다시 호출하지 않고 `pending` 또는 `credited`를 반환합니다. 수신 지갑이나 금액 변경은 거절합니다. |
| 크레딧 발급 | 검증된 전송 위치, 결제 요청, WAL 예치와 잠금 ID | 같은 입금은 기존 발급 결과를 반환합니다. 같은 요청을 다른 거래로 다시 제출해도 추가 발급하지 않습니다. |
| 저장비 | 방, 1,000건 묶음 순번, 내용 해시, 등록 객체 ID | 진행 중인 등록은 기존 객체를 반환합니다. 인증을 마친 묶음의 재등록과 다른 묶음의 객체 재사용을 거절합니다. |
| 실행자 보상 | 묶음 해시, 등록 객체, 검증한 실행자와 보상액, 고유 지급 ID | 지급 요청을 먼저 기록합니다. 결과가 불확실하면 기존 영수증만 조회합니다. 확정된 묶음은 같은 결과를 돌려줍니다. |

### 충전 시도와 발급

`await ledger.payOnce({payer, requestId, wallet, netTokens}, submit)`는 첫 요청을 저장한 뒤 `submit(payment)`을 한 번 호출합니다. 같은 시도의 재전송에는 처음 만든 요청 번호를 계속 사용하세요. 다른 요청 번호는 별도 결제로 취급합니다. `wallet`은 크레딧을 받을 채팅 주소이고 `netTokens`는 최소 단위의 양수 `bigint`입니다.

`ledger.paymentStatus({payer, requestId})`는 기록이 없으면 `null`, 요청이 기록됐으면 `pending`, 크레딧까지 발급됐으면 `credited` 상태를 반환합니다. `submit`의 반환값으로 발급하지 않습니다. 입금과 WAL 증명을 확보한 뒤 `ledger.activate(receiptProof, fundingProof)`로 발급을 확정합니다. 중간에 앱을 닫거나 응답이 끊겼으면 같은 요청 번호로 상태를 조회하고 원래 입금의 검증을 이어갑니다.

### 저장비와 실행자 보상

`ledger.vault.payment(number)`는 묶음별 상태, 등록비 `fee`, 예정 보상 `reward`, 검증된 지급 ID `paymentId`와 확정 누계 `paidWal`을 반환합니다. 등록 전에는 `null`입니다.

- `registered`에서는 등록비만 확정됐습니다. `certify(number, proof)`가 객체와 보관 기간, 실행자를 검증하고 지급 요청을 먼저 기록합니다.
- `pending`은 지급 여부 확인이 필요한 상태입니다. `certify`를 다시 호출하면 `rewardReceipt(digest)`로 기존 결제만 조회합니다. 이미 받은 영수증은 `confirmReward(number, receipt)`로 제출할 수 있습니다.
- `settled`에서는 인증 목록과 보상이 확정됐습니다. 다시 열어도 원래 실행자와 지급액을 유지합니다. 보상액이 0인 경우 지급 함수를 호출하지 않습니다.
- `unverified`는 보상 이력을 남기지 않던 이전 버전에서 등록된 묶음입니다. 기존 인증과 지급 증명을 확인해야 하며 자동으로 다시 지급하지 않습니다.

**보장 범위는 같은 로컬 원장입니다.** 재시작 복구에는 동일한 SQLite 파일이 필요합니다. 다른 인스턴스가 먼저 기록했다면 최신 원장을 다시 엽니다. 요청을 기록한 직후 실제 전송 전에 종료된 경우에도 자동 재결제하지 않습니다. 확인할 증명이 없으면 대기 상태가 유지됩니다. 독립된 기기와 실제 체인에서의 중복 송금 방지에는 결제 프로그램과 금고 계약의 검증이 필요합니다.

## WAL 금고 정산

Node.js 24에서 `npm run demo:vault`를 실행하면 두 지갑의 충전, 삭제, 1,000건 등록, 보상 응답 유실과 SQLite 복구를 확인할 수 있습니다. 예제는 가상 증명을 쓰며 실제 토큰과 WAL은 이동하지 않습니다.

`ledger.vault.summary()`는 전체 금고의 로컬 집계입니다. `ledger.vault.settlement(number)`는 등록된 묶음의 예산, 지출, 저장비와 보상 지급 ID, 지갑·발급 번호·잠금 ID별 부담량 `allocations`를 반환합니다. 등록 전에는 `null`입니다. 각 전송권이 실제로 소진된 글과 일치하고 삭제되지 않았으며 확정된 순서인지 확인합니다.

| 항목 | 집계 기준 |
| --- | --- |
| `pledgedWal` | 발급한 크레딧에 실제 배정한 누적 준비금입니다. 발급 시점의 누적 잠금액 `lockedWal`에서 초과 잠금액 `excessLockedWal`을 제외합니다. |
| `allocatedWal` | 등록된 묶음 수 × 1,000 × 전송권당 준비금입니다. |
| `paidWal` | 검증된 저장비 `storagePaidWal`과 실행자 보상 `rewardPaidWal`의 합입니다. |
| `rewardReservedWal` | 등록 후 보상 확정 전까지 예약한 금액입니다. 지급 요청 결과가 불확실한 `rewardPendingWal`도 여기에 포함합니다. |
| `balanceWal` | 배정액에서 확정 지출을 뺀 장부 잔액입니다. 미사용 전송권 `unusedWal`, 미등록 글 `awaitingUploadWal`, 삭제한 글 `deletedWal`, 예약 보상과 묶음 잔여 예산 `retainedWal`의 합과 일치해야 합니다. |

초과 잠금액과 삭제한 글의 준비금은 다음 묶음에 배정하지 않습니다. 묶음 잔여 예산도 다른 묶음의 결제 상한을 올리거나 자동 환급하는 데 쓰지 않습니다. 금액은 모두 최소 단위 `bigint`입니다. 장부 잔액에는 지급 여부를 확인 중인 금액이 포함되므로 실제 체인 잔고와 구분합니다.

`pledgedWal()`은 누적 배정액을 보고합니다. 금고는 견적 전, 등록 호출 직전, 등록 증명 기록 시점과 신규 보상 요청 전에 누적 배정액을 다시 확인합니다. `verifiedRegistration`은 확정 여부 `finalized`, `digest`, `objectId`, `fee`, `minEpochs`와 함께 `chainId`, `vaultId`, `coinType`, `paymentId`를 검증해야 합니다. 저장비와 보상에 같은 지급 ID를 다시 사용할 수 없습니다. 이전 형식에 지급 ID가 없으면 `storagePaymentId`를 `null`로 유지하고 기존 저장비를 한 번만 복원합니다.

## 묶음 생성과 검증

한 방에서 서명·전송권·보관·순서 검증을 통과한 미삭제 메시지를 순서대로 1,000건씩 묶습니다. 지갑이 달라도 같은 대기열에 넣습니다. 초안, 서명 대기, 삭제 이벤트와 중복 전송은 건수에 포함하지 않습니다. 999건까지는 대기하고 1,000번째 글이 확정되면 첫 묶음을 만듭니다. 1,001번째 글은 다음 묶음의 첫 행입니다.

| 호출 | 결과 |
| --- | --- |
| `ledger.batchStatus()` | 한 묶음의 크기 `pageSize`, 고정된 수 `locked`, 등록 전 완성된 수 `ready`, 첫 등록 후보 번호 `next`, 남은 글 수 `waiting`, 다음 묶음 완성에 더 필요한 수 `needed` |
| `ledger.batch(number)` | 1부터 시작하는 묶음의 읽기 전용 `{header, bytes}`를 반환합니다. 완성 전에는 `undefined`입니다. |
| `ledger.verifyBatch(number, candidate)` | 현재 로컬 원장의 해당 순번과 대조합니다. 재구성 전의 낡은 후보, 순서가 바뀐 본문, 새로 계산한 잘못된 헤더도 거절합니다. |
| `readPage(header, bytes, expectedDigest, ports)` | 신뢰하는 해시와 대조한 뒤 1,000건 전부를 검증합니다. 성공하면 읽기 전용 `rows`와 앞 묶음의 해시 `previous`를 반환합니다. |
| `verifyBatchChain(batches, expectedDigest, ports)` | 첫 묶음부터 시간순으로 나열한 전체 배열을 마지막 해시부터 역순으로 확인합니다. 중간 묶음 누락, 순서 변경, 전송권·요청 재사용, 같은 발급 번호의 지갑 변경을 거절합니다. 성공하면 묶음 수와 메시지 수, 마지막 해시를 반환합니다. |

`expectedDigest`는 신뢰하는 원장이나 검증한 인증 목록에서 별도로 얻어야 합니다. 첨부된 헤더와 본문을 함께 바꿀 수 있는 상대에게서 기준 해시까지 받아 쓰면 원래 순서를 증명할 수 없습니다. 외부 묶음만으로는 실제 입금과 전송권 발급 여부를 알 수 없습니다.

각 묶음은 방 ID, 순번, 앞 묶음의 해시와 메시지 행을 UTF-8 JSON으로 직렬화합니다. 첫 묶음의 연결값은 `genesis`입니다. 검증기는 문자열과 `Uint8Array`를 지원하며, 바이트 길이, SHA-256, 저장 식별자, JSON 형식과 모든 작성자 서명을 확인합니다. 등록 직전에도 다시 검사합니다. 한 건이라도 실패하면 그 묶음을 반환하지 않으며 결제와 본문 고정도 진행하지 않습니다. 등록 전 삭제는 해당 묶음부터 뒤의 후보를 다시 구성하고 사용량은 유지합니다.

### 로컬 예제

프로젝트 루트에서 Node.js 24로 실행합니다. `generate`는 새 파일에 테스트용 공개 키 두 개와 1,000건 묶음을 저장하고 마지막 줄에 기준 해시를 출력합니다. 기존 파일을 덮어쓰지 않습니다. `verify`의 `TRUSTED_DIGEST`에는 보관해 둔 해시를 넣습니다.

```sh
npm run demo:batches
npm run demo:batches -- generate example.json
npm run demo:batches -- verify example.json TRUSTED_DIGEST
```

예제는 임시 Ed25519 키와 합성 메시지, 테스트용 저장 식별자를 사용합니다. 실제 지갑에 연결하거나 Walrus에 업로드하지 않습니다.

## 전체 흐름

```text
지갑에서 런칭 토큰으로 충전
  → Solana 입금 확정 → 스왑·체인 간 정산 → Sui 금고의 충전별 WAL 배정 증명 확인
  → 지갑에 고유 전송권 발급
  → 글마다 고유 전송권 배정 → 서명한 글을 SQLite에 저장 → P2P로 전파
  → 임시 보관과 순서 합의 → 전송권 1개 소진
  → 방 전체의 미삭제 글 1,000건으로 업로드 준비 → 등록 전 삭제 시 남은 글로 다시 구성
  → 공개 업로더가 Sui 계약 호출 → 금고에서 WAL 결제와 등록 성공 시 해당 묶음 고정
  → Walrus 업로드·인증 → 목록 확정과 실행 보상
  → 최근 글 1,000건 조회 → 위로 스크롤하면 이전 1,000건
```

### 1. 충전하고 한 번만 반영하기

1. Solana 지갑이 충전할 토큰 수량, 채팅 주소, 받을 전송권 수, 최소 교환량, 비용 상한, 만료와 고유 요청 번호를 확인하고 서명합니다. Pump.fun 런칭 토큰의 실제 mint, Token Program, 가격은 미정입니다. 기호와 이름만으로는 받지 않습니다. 채팅 전용 키와 위젯에는 출금 권한이 없습니다.
2. Solana 쪽 충전 프로그램은 방과 버전, 허용된 mint·decimals·소유자·수령 금고, 실제 순수령량, 처리 결과를 검사합니다. [Solana의 토큰 전송](https://solana.com/developers/docs/tokens/basics/transfer-tokens)과 [트랜잭션](https://solana.com/developers/docs/core/transactions)을 기준으로 설계합니다. 확정 전에는 충전 대기로만 표시합니다.
3. 입금마다 검증된 전송 위치로 `depositId`를 계산합니다. 같은 입금을 다른 발급 번호(`grant`)나 채팅 주소로 제출해도 다시 충전할 수 없습니다. 결제 지갑별로 서명한 요청 번호까지 구분해, 같은 요청에 새 거래 서명이 발급된 경우에도 크레딧을 한 번만 지급합니다.
4. 후보 경로는 런칭 토큰 자동 스왑 → 양 체인이 지원하는 결제 자산 이전 → Sui에서 WAL 확보입니다. 사용자가 정한 상한을 넘기거나 기한이 지난 견적을 재사용하지 않습니다. **브리지와 스왑 경로는 아직 선정하지 않았습니다.** 검증 가능한 출처와 동일 입금에 대응하는 WAL 예치가 모두 필요합니다. 한 운영자의 입금 확인 API나 클라이언트가 보낸 거래 해시만으로는 발급하지 않습니다.
5. 모델의 가격은 최소 단위 정수로 관리합니다. 한 견적에서 `수량 = 순입금량 / 단가`가 양의 정수이고 `확보한 WAL ≥ 수량 × 전송권당 준비금`이어야 합니다. 나누어떨어지지 않는 입금은 전송 전에 차단합니다. 입금과 WAL 예치의 고유 ID를 각각 한 번만 씁니다.
6. 체인 간 처리가 지연되면 같은 입금에서 재개합니다. 환불은 상대 체인에서 발급이 영구히 차단됐다는 검증 가능한 취소 증명이 있을 때만 확정합니다. 대기 시간만으로 환불과 발급이 동시에 가능해져서는 안 됩니다. 실제 환불·브리지 검증기는 배포 전 요구사항입니다.

#### 입금 중복 처리 방지

**확정된 전송 한 건당 한 번만 충전합니다.** 거래 한 건에 서로 다른 전송이 여러 개라면 각 전송에 별도 요청 번호와 증명이 있어야 합니다. 같은 입금이 다른 RPC를 통해 반복 수신돼도 이미 사용한 크레딧이나 삭제한 글의 전송권이 복원되지 않습니다.

- `policy.chainId`와 `policy.programId`에 대상 네트워크와 충전 프로그램을 고정합니다. 프로그램 주소와 결제 지갑은 32바이트 Base58 주소입니다.
- `ports.finalizedDeposit`은 검증한 `finalized: true`, `room`, `version`, `mint`, `wallet`, `grant`, `netTokens`에 아래 필드를 더해 반환합니다. 미확정·실패 거래, 처리 결과가 모호한 입금은 거절합니다. 어댑터가 실제 체인 증명을 확인해야 합니다.
- 정산과 금고 배정 증명도 같은 입금 ID에 연결합니다. 모든 검증 어댑터는 복구와 재시도 때 호출되므로 자금을 이동시키지 않습니다.

| 입금 검증 결과 | 식별 기준 |
| --- | --- |
| `chainId`, `programId` | 정책과 동일한 네트워크와 프로그램 |
| `txSignature` | [Solana 거래의 첫 번째 서명](https://solana.com/developers/docs/core/transactions/transaction-structure)을 Base58로 인코딩한 값 |
| `instructionIndex`, `innerInstructionIndex` | 0부터 세는 외부 명령 위치와 [해당 명령에 속한 전체 내부 명령 목록](https://solana.com/developers/docs/rpc/json-structures)에서의 위치. 외부 명령이 직접 전송했다면 내부 위치에 `null`을 명시합니다. 생략하거나 필터링한 결과의 순번을 쓰지 않습니다. |
| `payer`, `requestId` | 충전을 승인한 결제 지갑과 그 지갑이 서명한 고유 요청 문자열. 결제 지갑은 크레딧을 받을 채팅 주소(`wallet`)와 다를 수 있습니다. |

`deposits.mjs`의 `depositId`는 `["afterbell/solana-deposit/v1",chainId,programId,txSignature,instructionIndex,innerInstructionIndex]`를 UTF-8 JSON으로 직렬화해 SHA-256으로 해시합니다. 요청은 `["afterbell/charge-request/v1",chainId,programId,payer,requestId]`를 같은 방식으로 해시합니다. 두 키 모두 방 전체에서 고유합니다.

- `ledger.depositReceipt(receiptProof)`로 확정 입금을 먼저 조회할 수 있습니다. 이미 처리했다면 발급 영수증, 새 입금이면 `null`을 반환합니다. 충돌하거나 검증할 수 없는 입금은 오류를 냅니다. 조회는 입금을 예약하지 않습니다.
- `ledger.activate(receiptProof, fundingProof)`에 같은 검증 결과가 들어오면 기존 영수증을 반환합니다. 입금 위치, 요청, 발급 번호, 받는 지갑, 수량, 예치 내역이 서로 충돌하면 거절합니다. 미확정·부족한 예치나 저장 실패가 발생하면 같은 입금으로 재시도할 수 있습니다.
- SQLite는 `room_deposits`의 입금·요청 고유 키와 원장 기록, 마지막 해시를 한 트랜잭션에서 저장합니다. 동시 쓰기 중 다른 인스턴스가 먼저 기록하면 뒤처진 인스턴스는 원장을 다시 열어 영수증을 확인합니다. 이전 형식 원장은 입금 위치와 요청, WAL 연결을 원래 증명으로 모두 재검증할 수 있을 때만 새 색인을 만듭니다. 누락이나 충돌이 있으면 이관을 중단하며 기존 원장을 비우지 않습니다.

이 보장의 범위는 한 원장입니다. 독립된 기기와 체인에서 실제 중복 송금까지 막으려면 결제 프로그램과 정산 계약이 같은 식별자를 확인하고 사용 여부를 기록해야 합니다. 현재 설치판은 무료입니다.

#### WAL 준비금 발급 조건

**검증된 배정액이 충전분 전체를 담보할 때만 발급합니다.** `필요량 = 발급 수량 × walPerCredit`이며, `필요량 ≤ 전용 배정액 ≤ 확정 정산액`이어야 합니다. 한 단위라도 모자라면 발급과 잔액 변경을 모두 보류합니다. 예를 들어 2개 발급에 20이 필요한 경우 정산액이 30이어도 전용 배정액이 19이면 발급량은 0개입니다. 배정액이 25인 경우 2개를 발급하고 누적 준비금에는 20을 더합니다. 초과분 5를 다른 입금의 담보로 재사용할 수 없습니다.

1. `policy.walChainId`, `policy.walVaultId`, `policy.walCoinType`으로 Sui 네트워크, 금고 주소, WAL의 전체 코인 타입을 고정합니다. 이 모델에서 주소와 객체 ID는 `0x`와 소문자 16진수 64자로 표기합니다. [Walrus 공식 안내](https://docs.wal.app/docs/walrus-client/walrus-cli)에 따라 코인 타입은 발행 패키지 주소까지 포함한 `<package>::wal::WAL`이며, WAL 수량은 최소 단위인 FROST를 `bigint`로 다룹니다. 방을 열 때 `maxWrite + reward ≤ 1,000 × walPerCredit`도 확인합니다.
2. `ledger.walRequirement(receiptProof)`는 확정 입금을 검증해 발급 수량(`quantity`), 필요한 준비금(`requiredWal`), 입금 ID와 대상 금고 정보를 반환합니다. 이 조회는 준비금을 배정하거나 잔액을 올리지 않습니다.
3. `ports.settledWal(fundingProof)`는 확정 정산 결과 `{id, final: true, wallet, grant, depositId, amount, reserveProof}`를 반환합니다. `ports.verifiedWalReserve(reserveProof)`가 금고의 전용 배정 증명을 별도로 검증합니다. 두 어댑터 모두 동기식이며, 외부 입력에 포함된 완료 표시나 단순 금고 잔액만으로 증명을 만들 수 없습니다.
4. `ledger.activate`는 아래 항목을 모두 대조하고 입금·요청·정산·배정 ID가 각각 한 번만 사용되도록 기록합니다. 조건을 충족하지 못하면 같은 입금에 적합한 증명을 붙여 재시도합니다. `ledger.walReserve(wallet, grant)`로 발급 시점의 정산액(`settledWal`), 배정액(`lockedWal`), 필요량과 전용 배정 객체 ID를 확인합니다. 다른 지갑이나 미발급 건에는 `null`을 반환합니다.

| 금고 검증 결과 | 발급에 필요한 조건 |
| --- | --- |
| `finalized`, `state`, `irrevocable` | 각각 `true`, `"locked"`, `true`. 충전별 배정이 확정됐고 임의로 회수할 수 없어야 합니다. |
| `id`, `chainId`, `vaultId`, `coinType` | 고유한 전용 배정 객체와 정책에 지정한 네트워크·금고·코인 타입이 필요합니다. |
| `room`, `version`, `wallet`, `grant`, `depositId`, `fundingId` | 방, 견적 버전, 수령 지갑, 발급 ID, 입금 ID, 정산 ID가 일치해야 합니다. |
| `lockedWal` | 이번 충전에만 배정된 실제 금액입니다. 필요량·정산액·배정액은 모두 양의 64비트 부호 없는 정수 범위에 있어야 합니다. |

SQLite의 `room_wal_reserves`는 정산 ID와 전용 배정 객체 ID에 각각 고유 제약을 둡니다. 원장, 입금 색인, 배정 증명 해시와 마지막 해시는 함께 저장됩니다. 재시작 시에는 발급 시점의 확정 증명을 재검증합니다. 이후 저장비를 지불한 금고의 현재 잔액을 과거 증명으로 쓸 수 없습니다. 이전 형식의 원장도 각 입금에 대한 원래 배정 증명을 복원해야 열립니다. 한 건이라도 확인하지 못하면 이전 기록을 보존하고 이관을 중단합니다.

테스트의 금고와 증명은 로컬 검증용입니다. 실제 운영에는 독립적으로 검증 가능한 Sui 금고의 배정 기록, 지정된 용도로만 지출할 수 있는 계약, 체인 간 증명 검증기가 필요합니다.

### 2. 서버 없이 순서와 잔액을 유지하기

- 새 글은 `[room, kind, wallet, grant, slot, value, retryKey]` 순서의 JSON 배열에 서명합니다. 삭제와 기존 글은 마지막 필드가 없는 원래 형식을 사용합니다. 글의 value는 UTF-8 본문의 SHA-256, 삭제의 value는 원글 ID입니다. 글 ID는 서명 대상 배열의 SHA-256입니다. 동일 전송권의 동일 글 재전송은 같은 결과를 돌려줍니다. 다른 글에 재사용하면 거부합니다.
- 한 지갑의 잔액은 활성화된 발급량 합계에서 사용한 서로 다른 `(grant, slot)` 수를 뺀 값입니다. 지갑별 조회에는 총 충전량, 소비량, 잔액, 삭제 수를 따로 둡니다. 충전 횟수와 글 수를 같게 취급하지 않습니다.
- **작성 직후**에는 서명한 글을 로컬에 남기고 전파합니다. **확정**에는 본문 저장 영수증과 공통 순번에 대한 합의 증명이 필요합니다. 모델의 `verifyOrder`는 이 두 결과를 인자로 받습니다. 실제 합의는 구현하지 않았습니다.
- 제안하는 합의 방식은 경제적 담보를 가진 독립 참여자 집합과 검증 가능한 교체 기록입니다. 한 기간의 검증자 수를 3f+1로 정할 경우 2f+1의 같은 순번·이전 상태·지출 집합·새 상태에 대한 서명을 요구합니다. 정직한 검증자는 상충하는 확정 기록에 중복 서명하지 않아야 합니다. 독립 보관 노드의 영수증은 메시지 ID, 본문 해시와 보존 기한을 포함합니다. 참여자가 부족하면 확정을 보류합니다. 누가 검증자로 참여하고 교체되는지, 장애 복구와 담보 규칙은 추가 설계가 필요합니다.
- 글은 금고가 업로드 등록을 완료할 때까지 작성자가 삭제할 수 있습니다. 삭제된 글도 사용량에 포함합니다. 등록 전의 글은 기기와 임시 복제본에 보관합니다. 모든 사본이 사라지면 복구할 수 없습니다.

#### 지갑 로그인과 메시지 서명

[Solana 지갑 어댑터](solana-wallet.mjs)는 기존 채팅과 같은 Wallet Standard 로그인 절차를 사용합니다. 루트에서 `npm ci` 후 Node.js 24로 사용합니다. 앱이 지갑 객체와 검증된 입금·예치·합의 증명을 제공해야 합니다. 지갑이 감지되지 않는 기기에서 외부 지갑을 자동으로 생성하지 않습니다.

```js
import {createSolanaRoom} from "./solana-wallet.mjs";

const app = createSolanaRoom(policy, ports, {database: "wallet-room.sqlite"});
try {
  const session = await app.signIn(wallet, {publishAndWaitForProof});
  // 실제로 검증된 충전 증명이 있을 때만 발급합니다.
  app.ledger.activate(receiptProof, fundingProof);
  const requestId = crypto.randomUUID();
  const sent = await session.sendPost({requestId, body});
  // 사용자가 삭제를 선택했을 때만 호출합니다.
  if (deleteRequested) await session.deletePost({messageId: sent.messageId});
} finally {
  app.close();
}
```

- 로그인 문구에 방 식별자 `afterbell/public-room/paid/v2`와 지갑 주소, 출처, 32바이트 난수, 발급·만료 시각을 넣습니다. 로그인은 2분 안에 승인해야 하며 세션은 30분 뒤 만료됩니다. `session.address`는 서명한 지갑의 전체 주소입니다. `session.close()`로 로그아웃합니다.
- `session.sendPost`와 `session.deletePost`는 로그인한 주소를 사용합니다. 원본 메시지 서명에는 본문 해시와 전송권·작성 요청 키가, 삭제 서명에는 원글 ID와 전송권이 포함됩니다. 서명 요청 전후에 계정을 확인하고 서명된 바이트와 Ed25519 서명을 검증합니다. 서명 세션은 임의 문자열 서명이나 거래 서명 기능을 제공하지 않습니다.
- 서명 중 계정이 끊기면 해당 요청을 전파하지 않습니다. 같은 지갑으로 다시 로그인한 뒤 `session.sendPost({requestId})`로 미확정 요청을 재개합니다. 서명 원본을 저장한 뒤 전송에 실패했다면 기존 서명을 사용합니다. 이미 전파한 메시지의 확정 여부는 원장에서 확인합니다.
- 공개키와 서명은 Base58로 표현합니다. `app.history()`와 `app.archivedHistory()`는 각 글의 서명을 개별 검증하며 SQLite 재시작도 같은 검증을 거칩니다. 검증된 공개키만 메모리에 최대 256개까지 보관합니다. 서명 결과를 재사용하지 않습니다.
- 어댑터 검사는 `npm run check:chat`에 포함됩니다. 테스트 지갑은 실제 Ed25519 키로 서명하고, 입금·WAL·합의 증명은 테스트 대역을 사용합니다. 설치판의 무료 채팅을 유료로 전환하지 않습니다.

#### 메시지별 전송권 사용

**글 한 건에 `(grant, slot)` 한 쌍을 배정합니다.** `grant`는 WAL 준비금이 확보된 충전 건의 고유 번호이고, `slot`은 해당 충전 건 안에서 0부터 시작하는 번호입니다. 충전 건이 다르면 같은 `slot`을 쓸 수 있습니다.

#### 재전송과 중복 차감 방지

**새 글을 작성할 때만 `requestId`를 만들고 재전송할 때는 저장한 값을 그대로 사용합니다.** 같은 지갑이 같은 요청을 다른 전송권으로 다시 서명해도 최초 확정된 글 ID를 돌려줍니다. 잔액, 사용 내역, 확정 순번과 묶음 건수는 그대로입니다. 같은 요청으로 본문을 바꾸면 거절합니다. 같은 문장을 별도로 작성한 경우에는 각각 한 건으로 셉니다.

```js
const requestId = crypto.randomUUID();
const hooks = {signText, publishAndWaitForProof};
const receipt = await ledger.sendPost({wallet, requestId, body}, hooks);
```

- `sendPost`는 한 원장 인스턴스에서 동시에 들어온 같은 요청의 서명과 전파를 한 번만 수행합니다. `signText`는 서명할 문자열을 받고 `publishAndWaitForProof`는 서명된 이벤트를 받아 확정 증명을 반환합니다. 두 함수 모두 비동기로 실행할 수 있습니다.
- 타임아웃이나 재시작 뒤에는 `await ledger.sendPost({wallet, requestId}, hooks)`로 이어서 보냅니다. `ledger.pendingPosts(wallet)`에서 미확정 요청을 찾을 수 있습니다. 이미 서명했다면 그 서명을 재사용하고, 이미 확정됐다면 전파 없이 기존 결과를 돌려줍니다. 삭제된 글은 `deleted`로 남습니다. 같은 요청을 다른 기기에서 이어 보내려면 원래 작성 요청 ID를 그 기기에도 전달해야 합니다.
- 원본 요청 ID는 로컬에 보관합니다. 전송하는 `retryKey`는 `postRequestKey(wallet, requestId)`가 계산한 `[room, "post-request/v1", wallet, requestId]`의 JSON UTF-8 바이트에 대한 SHA-256입니다. 서명에 전송권과 이 키를 함께 묶습니다. 재서명으로 후보 ID가 달라질 수 있으므로 호출자는 최종 응답의 `messageId`를 사용합니다.
- SQLite는 `(wallet, retry_key)`의 중복 소진을 차단합니다. 다른 전송권이 먼저 확정되면 남은 로컬 예약을 같은 트랜잭션에서 해제합니다. 재시작 시 서명된 원장에서 키와 사용 내역을 다시 검증합니다. 같은 원장의 확정 내역이 있으면 대기열이 사라져도 이전 결과를 찾을 수 있습니다. 서로 격리된 두 원장이 하나의 확정 순서에 동의하려면 별도의 합의가 필요합니다.
- 기존 데이터베이스는 열 때 자동 변환하며 서명과 글 ID를 유지합니다. 요청 키가 없는 기존 글은 같은 전송권의 원본 재전송을 식별합니다. 다른 전송권으로 새로 서명한 기존 글까지 연결할 수는 없습니다. 새 서명과 보관 형식을 읽는 기기는 모두 새 검증기를 사용해야 합니다.

#### 서명과 전송을 따로 처리하기

서명 시점과 전파 시점을 구분하려면 아래처럼 `sendPost`의 각 단계를 직접 호출할 수 있습니다.

```js
import {signable} from "./room.mjs";

// requestId는 최초 작성 시 생성해 보관한 고유 값입니다.
let job = ledger.preparePost({wallet, requestId, body});
if (job.state === "reserved") {
  const signature = await signText(signable(job.event));
  job = ledger.queuePost({wallet, requestId, body, signature});
}
if (job.state === "queued") {
  const orderProof = await publishAndWaitForProof(job.event);
  const id = ledger.accept(job.event, orderProof);
}
```

`signText`와 `publishAndWaitForProof`는 호출자가 연결할 서명 및 전파 함수입니다. 실제 전파는 `queuePost`가 서명을 검증하고 저장을 마친 뒤 시작합니다. 전송 중 연결이 끊기면 `ledger.pendingPosts(wallet)`에서 대기 글을 복구합니다. 같은 요청 ID로 `preparePost`를 다시 호출해도 됩니다.

| `ledger.postStatus(wallet, requestId)`의 상태 | 전송권 처리 |
| --- | --- |
| `reserved` | 서명 대기 중입니다. 다른 글에는 이 번호를 배정하지 않습니다. 전파 전 서명을 취소했다면 `ledger.cancelPost({wallet, requestId})`로 배정을 해제합니다. |
| `queued` | 서명한 메시지를 보관 중입니다. 저장·순서 증명이 늦어지면 같은 `event`를 다시 전송합니다. 같은 작성 요청이 다른 번호로 확정될 때까지 이 번호를 임의로 해제하지 않습니다. |
| `confirmed` | 서명, 본문, 보관과 순서 증명을 확인하고 1개를 차감했습니다. 같은 메시지의 재전송은 기존 글 ID를 돌려줍니다. |
| `deleted` | 원글의 전송권으로 삭제를 확인했습니다. 추가 차감과 환급은 없습니다. |
| `conflict` | 다른 기기의 서명된 글이 같은 전송권으로 먼저 확정됐습니다. 로컬 글의 전송을 중단하고 다음 번호를 자동 차감하지 않습니다. |

- 등록되지 않은 요청의 상태는 `null`입니다. `ledger.ticketReceipt({wallet, grant, slot})`은 소진된 전송권에 연결된 원글 ID와 확정 순번(`position`), 삭제 확정 순번(`deletedAt`)을 반환합니다. 소진 전이거나 지갑이 일치하지 않으면 `null`입니다.
- 예약은 로컬 동작이라서 잔액과 공개 원장의 마지막 해시가 그대로 유지됩니다. 두 크레딧을 모두 예약하면 잔액이 2여도 새로 배정할 번호는 없습니다. 확인된 전송만 잔액에서 뺍니다.
- SQLite 사용 시 같은 파일을 여는 프로세스들이 `room_outbox`를 공유합니다. 확정 시 `room_ticket_spends`에 전송권과 원글 ID를 한 번만 기록하고 대기열의 본문과 서명을 비웁니다. 모두 같은 트랜잭션으로 처리하므로 저장에 실패하면 차감 없이 다시 시도할 수 있습니다. 원글을 삭제해도 소진 기록은 남습니다.
- 대기열에는 확정 전 본문이 평문으로 남습니다. 비밀값은 넣지 마세요. 서로 다른 기기의 독립 원장 사이에는 예약이 공유되지 않습니다. 최종 사용 순서를 판정하는 합의 증명은 외부 어댑터에서 검증해야 합니다.

#### 업로드 전 삭제와 크레딧

**작성자는 해당 글의 업로드 등록이 성공하기 전까지 삭제할 수 있습니다. 사용한 크레딧은 환급되지 않으며 삭제 비용은 없습니다.** 잔액이 0이어도 삭제 가능합니다. 원문과 같은 지갑으로 원래 전송권 번호와 원글 ID를 묶어 서명합니다. 서명, 보관 및 순서 증명이 모두 확인돼야 삭제가 확정됩니다.

```js
// messageId는 전송이 확정됐을 때 받은 원글 ID입니다.
const target = {wallet, messageId};
const status = ledger.prepareDelete(target);
if (status.state === "deletable") {
  const result = await ledger.deletePost(target, {signText, publishAndWaitForProof});
  // result.state가 "deleted"이면 result.deletedAt은 삭제가 확정된 순번입니다.
}
```

| 조회 상태 | 동작 |
| --- | --- |
| `deletable` | 아직 등록되지 않은 글입니다. 서명 대기 중에는 삭제가 보장되지 않습니다. |
| `deleted` | 원글을 다시 전송하거나 삭제를 재시도해도 글이 복원되지 않고 사용량과 삭제 수가 그대로 유지됩니다. |
| `locked` | 등록이 완료된 묶음의 글입니다. 업로드나 Walrus 인증이 아직 진행 중이어도 삭제할 수 없습니다. 이전 버전에서 이미 닫힌 묶음도 이 상태로 유지합니다. |

- **삭제가 먼저 확정되면** 대기 중인 글과 SQLite 원문을 제거하고 이전 묶음의 등록 요청을 거절합니다. 1,000건에서 하나를 삭제하면 999건이 남아 다음 글을 기다립니다. 1,001건에서 하나를 삭제하면 남은 1,000건이 전송 순서대로 묶입니다. 이후 묶음의 해시도 다시 계산합니다.
- **등록이 먼저 확정되면** 그 묶음만 잠깁니다. 서명을 미리 받아 둔 삭제 요청도 거절합니다. 견적 초과나 등록 실패로 확정되지 않은 묶음은 계속 삭제할 수 있습니다. 등록 성공 후 응답만 유실됐다면 같은 영수증을 다시 사용합니다.
- `ledger.awaitingUpload`는 등록 전 전체 글 수, `ledger.waiting`은 그중 1,000건을 채우지 못한 나머지 글 수입니다. `ledger.latest`는 등록 전 후보도 포함한 마지막 완성 묶음 번호입니다. `ledger.batch(n)`의 미등록 결과는 바뀔 수 있습니다. 업로더는 `ledger.vault.register(certificate)`로 등록을 확인하고 영수증의 헤더와 일치하는 묶음만 사용합니다.
- 삭제 후 원글의 서명, 본문 해시, 소진 영수증과 삭제 기록은 남습니다. 전송권을 다시 쓸 수 없고 `walletHistory`의 삭제 항목은 `delta: 0n`입니다. 이미 타인이 저장한 사본은 회수할 수 없습니다. 삭제된 행이 포함된 이전 읽기 요청이 거절되면 최신 `snapshot`으로 다시 조회합니다.
- `deletePost`는 이미 확정된 글에 사용합니다. 서명 전 초안은 `cancelPost`로 취소할 수 있습니다. 서명 후 전송 대기 중인 글은 확정 여부를 먼저 확인합니다.

#### 지갑별 크레딧 조회

확정 입금과 WAL 예치가 모두 검증되면 `activate`가 해당 지갑에 전송권을 발급합니다. `accept`는 서명·본문·순서·임시 보관 증명을 통과한 글에 한해 1개를 차감합니다. 예를 들어 10개와 5개를 충전하고 글 4개 중 1개를 삭제하면 **충전 15개, 사용 4개, 삭제 1개, 잔액 11개**입니다. 보관 대상에는 3개가 남습니다.

| 호출 | 결과 |
| --- | --- |
| `ledger.walletStats(wallet)` | 충전 횟수 `topUps`, 순입금량 `netTokens`, 누적 WAL 준비금 배정액 `pledgedWal`, 충전량 `charged`, 사용량 `used`, 삭제 수 `deleted`, 잔액 `balance` |
| `ledger.creditStatus(wallet)` | `walletStats` 집계와 서명 전 예약 `reserved`, 확정 대기 `queued`, 즉시 사용 가능 수량 `available`, 새 전송권을 배정할 수 있는지 나타내는 `canPost` |
| `ledger.balance(wallet)` | 잔액만 조회합니다. 지갑별 합계와 잔액 조회에 전체 기록을 순회하지 않습니다. |
| `ledger.grantStats(wallet, grant)` | 입금별 WAL 예치 ID와 발급·사용·삭제·잔여 수량을 조회합니다. 없거나 다른 지갑의 발급 건이면 `null`입니다. |
| `ledger.nextTicket(wallet)` | 예약·소진되지 않은 다음 번호를 미리 봅니다. 배정할 번호가 없으면 `null`입니다. 실제 전송권은 `preparePost`로 배정합니다. |
| `ledger.walletHistory(wallet, {limit, before})` | 최근 순으로 충전·전송·삭제 내역과 증감량 `delta`, 처리 직후 잔액 `balanceAfter`를 반환합니다. 기본 50건, 최대 100건입니다. 다음 페이지는 `nextBefore`를 `before`에 넘기고 `null`에서 멈춥니다. |

전체 주소의 대소문자를 구분합니다. 처음 보는 정상 형식의 주소는 합계 0과 빈 내역을 반환합니다. 금액과 집계 수는 `bigint`이며 토큰과 WAL은 각각 최소 단위입니다. 초과 예치액은 준비금 배정액에 더하지 않습니다. 이 값은 누적 배정액이며 실제 금고 잔고는 별도로 확인해야 합니다. 충전 내역에는 `depositId`, `grant`, `funding`을 남기고, 전송과 삭제에는 원글 ID와 전송권 번호를 남깁니다. 본문이나 서명은 조회 내역에 포함하지 않습니다.

#### SQLite로 이어서 사용하기

`createRoom(policy, ports)`는 메모리에서 실행됩니다. 방과 가격 정책별로 전용 SQLite 파일 경로를 넘기면 충전, 전송, 삭제를 저장합니다. 아래 예시는 검증 어댑터와 공개 증명을 호출자가 준비한 경우입니다.

```js
import {createRoom} from "./room.mjs";

const ledger = createRoom(policy, ports, {database: "paid-v2.sqlite", expectedHead});
try {
  const receipt = ledger.depositReceipt(receiptProof) ?? ledger.activate(receiptProof, fundingProof);
  const reserve = ledger.walReserve(wallet, receipt.grant);
  const pending = ledger.pendingPosts(wallet);
  const totals = ledger.walletStats(wallet);
  const recent = ledger.walletHistory(wallet, {limit: 20});
  // 위 전송권 절차대로 서명 대기와 전송 대기를 구분합니다.
} finally {
  ledger.close();
}
```

- 처음 파일을 만들 때는 `expectedHead`를 생략합니다. 이후 신뢰할 수 있는 별도 위치에 마지막 커밋의 `ledger.journalHead`를 보관했다면 다시 열 때 `expectedHead`로 전달합니다. **파일 전체를 과거의 일관된 상태로 되돌리면 로컬 파일만으로는 감지할 수 없습니다.** 외부 기준값을 저장하고 배포하는 합의 서비스는 이 모델의 범위 밖입니다.
- 파일을 열 때 최초 기록부터 입금·예치·서명·순서 증명과 해시 연결을 다시 검증합니다. 합계는 이 과정에서 재구성합니다. 도중에 검증이 실패하면 부분 잔액을 반환하지 않습니다. 동시에 여러 인스턴스가 파일을 열었다면 최신 기록을 모르는 인스턴스의 새 쓰기는 거절합니다. 그 경우 닫고 최신 상태를 다시 엽니다.
- 본문은 별도 열에 평문으로 기록하며 삭제 시 본문 제거와 삭제 기록을 한 트랜잭션으로 처리합니다. 로컬 공개 증명에는 원문, 개인키, 인증 정보 등 비밀값을 넣지 마세요. 증명은 JSON으로 왕복할 수 있는 값과 `bigint`만 사용합니다. `$bigint`는 저장 형식의 예약 키입니다.
- 모든 검증 어댑터는 동기식입니다. 재시작 시에도 같은 증명을 확인할 수 있어야 합니다. `verifySignature`와 `verifyOrder`는 검증 성공 시에만 `true`를 반환합니다. 채팅의 최근 1,000건만으로는 이미 삭제한 글의 소진 내역이나 과거 입금을 복구할 수 없습니다.

### 3. 계약이 지불하고 누구나 실행하기

[Sui 트랜잭션](https://docs.sui.io/develop/transactions/txn-overview)은 서명한 호출로 상태를 바꿉니다. 1,000건이 됐을 때 앱이나 독립 실행자가 조건을 관찰해 호출합니다. 회사 전용 서명 키가 없어도 실행할 수 있게 설계합니다. 모두 오프라인이면 정산은 다음 호출까지 대기합니다.

| 상태와 호출 | 검사와 효과 | 실패하거나 재호출한 경우 |
| --- | --- | --- |
| `Funded` · 충전 확정 | 입금과 Sui 준비금을 하나의 전송권 묶음에 연결 | 미확정·잘못된 자산·중복 예치는 발급 보류 |
| `Ready` · 업로드 준비 | 방 ID, 묶음 번호, 이전 헤더 해시, 개수, 바이트 길이, 본문 묶음 SHA-256, 예상 Walrus blob ID를 계산 | 등록 전 삭제가 확정되면 이전 후보를 폐기하고 다시 계산 |
| `Registered` · `register` | 현재 묶음, 순번, 확정 증명, 예산과 견적 확인 후 WAL로 공간을 확보하고 등록. 등록 성공 시 본문을 고정하고 객체 ID 기록 | 같은 묶음에 기존 객체 반환. 가격 초과 시 재견적. 등록 후에는 기존 객체에 업로드 재개 |
| `Pending` · `certify` | 등록한 객체의 인증, 기간, 실행자를 확인하고 보상 요청을 SQLite에 먼저 기록 | 응답 유실 시 기존 지급 영수증 조회 |
| `Certified` · `certify` 또는 `confirmReward` | 지급 영수증을 검증하고 인증 목록과 확정 지급액을 함께 반영 | 다른 수신자·금액·객체나 재사용한 지급 ID 거절. 이미 확정된 묶음은 기존 결과 반환 |
| `Renewal` · 갱신 | 보관 만료 전에 별도 예산과 권한을 확인해 연장하고 같은 내용을 재검증 | 미구현. 갱신 자금이 없거나 만료되면 보관 완료로 계속 표시하지 않음 |

- 실행 모델의 `reserveAndRegister(header, fee, minEpochs, record)`는 동기식입니다. 등록 증명을 `record`에 한 번 전달하며 저장에 실패하면 등록도 중단해야 합니다. `verifiedRegistration`은 등록된 헤더 해시, 객체 ID, 수수료와 보관 기간을 확인합니다. SQLite 복구 시 등록 증명을 다시 검증하고 금고에 새 등록을 요청하지 않습니다. 실제 배포 시에는 공통 원장에서 등록과 삭제의 순서를 확정하고, 앱이 중단된 동안의 등록도 재조회해야 합니다. 로컬 파일만으로 서로 다른 기기의 확정 순서를 보장할 수는 없습니다.
- `rewardOnce(digest, keeper, amount, objectId)`는 첫 지급 요청에만 동기식으로 호출합니다. 결과가 불명확할 때 쓰는 `rewardReceipt(digest)`는 조회 전용입니다. `verifiedReward(proof)`는 검증된 `finalized: true`, 고유한 `paymentId`, `chainId`, `vaultId`, `coinType`, `digest`, `objectId`, `keeper`, `amount`를 반환해야 합니다. SQLite 복구 시 지급 당시의 인증 시점과 검증 결과를 재확인하고 지급 함수를 호출하지 않습니다. 저장비와 보상 합계는 `ledger.vault.paidWal`로 확인합니다.
- **저장비와 보상 시점이 다릅니다.** [Walrus 저장비](https://docs.wal.app/docs/system-overview/storage-costs)는 인코딩 크기와 보관 기간을 반영합니다. 등록에 들어간 WAL과 후속 보상을 구분합니다. 모델은 `쓰기 상한 + 실행 보상 ≤ 1,000 × 건당 WAL 준비금`을 요구합니다. SUI 가스, 교환·브리지 수수료, 임시 복제와 갱신 예산은 별도 산정 대상입니다. 테스트 숫자는 실제 요금이 아닙니다.
- **인증과 데이터 검증도 구분합니다.** [Walrus 인증 확인](https://docs.wal.app/docs/walrus-client/verifying-availability)에 따라 예상 객체 ID, blob ID와 크기가 같고, 인증된 상태이며 조기 삭제가 불가능하고, 최소 잔여 보관 기간을 충족해야 합니다. Move에서는 고정한 Walrus 패키지의 공개 접근자를 사용합니다. 업로더의 HTTP 성공 응답만으로 지급하지 않습니다.
- 내용의 올바른 순서와 결제 자격은 Walrus 인증만으로 입증되지 않습니다. 검증자들이 같은 원문으로 실제 Walrus blob ID와 해시를 계산하고, 사용한 전송권과 삭제 기록의 누적 상태를 묶음과 함께 인증해야 합니다. 모델은 이 검증을 `sealedHeader`라는 외부 경계에 둡니다. 실제 검증 로직과 자금 이동은 없습니다.
- 등록 비용을 이미 쓴 상태에서 인증 기한을 놓치는 경우 새 객체가 필요할 수 있습니다. 만료 증명·이전 작업 종료·별도 재시도 예산이 확인되기 전에는 같은 건으로 금고에서 다시 지불하지 않습니다. 등록을 취소해 돈을 자동 복구할 수 있다고 가정하지 않습니다.

### 4. 최신 1,000건과 과거 기록 읽기

1. 신규 기기는 Sui에서 검증한 최신 목록을 기준으로 `archivedHistory`를 엽니다. 기존 기기는 같은 시점의 확정 목록과 아직 미인증인 로컬 기록을 `snapshot`으로 고정합니다. 조회를 시작한 후 도착하는 글은 다음 새로고침에서 합칩니다.
2. 최근 미보관 글부터 채우고 부족한 만큼 이전 묶음에서 가져옵니다. [Walrus 객체별 읽기 경로](https://docs.wal.app/docs/http-api/reading-blobs)는 `GET /v1/blobs/by-object-id/<OBJECT_ID>`입니다. 실제 어댑터는 먼저 Sui에서 유효 기간과 현재 인증을 재확인해야 합니다.
3. 헤더 해시, 이전 묶음 연결, 길이, 바이트 해시, Walrus blob ID, 행 수와 작성자별 서명을 검사합니다. 한 페이지 안에서와 이전 페이지에 걸쳐 전송권 또는 지갑별 작성 요청 키가 반복되면 거절합니다. 본문 묶음은 UTF-8 JSON 배열 `[room, number, previous, rows]`이고 새 글의 행은 `[wallet, grant, slot, body, signature, retryKey]`입니다. 기존 글은 마지막 필드가 없는 5개 값으로 읽습니다. 검증 실패 시 현재 페이지를 버리고 같은 위치에서 다른 경로로 재요청합니다.
4. 미보관 3건과 두 묶음이 있으면 최신 1,000건, 이전 1,000건, 최초 3건 순서로 나옵니다. 등록했지만 아직 인증되지 않은 글도 원래 기기에 남깁니다. 신규 기기에는 미보관 부분을 검증해 줄 온라인 사본이 필요합니다.

## 실행해 보기

아래 기본 원장 테스트는 Node.js 24가 있으면 외부 패키지 없이 실행할 수 있습니다. 선택형 지갑 어댑터의 테스트에는 프로젝트 의존성이 필요합니다.

```sh
node --test tests/*.test.mjs
```

전체 프로젝트 루트에서는 `npm run check:protocol`을 사용합니다. `payments.mjs`는 충전 요청과 재시도를 관리합니다. `credits.mjs`는 발급량, 필요한 준비금, 잔액 변동과 사용 가능 수량을 계산합니다. `room.mjs`는 증명 검증과 원장 반영을 담당합니다. `batches.mjs`는 등록 전 대기열과 묶음 생성, 서명과 해시 연결 검증을 담당합니다. `reserves.mjs`는 준비금과 발급 조건을 검증합니다. `vault.mjs`는 공유 금고의 등록·인증·정산 순서를 표현합니다. `wallets.mjs`는 지갑별 집계와 사용 내역을, `messages.mjs`와 `outbox.mjs`는 서명과 전송권 배정, 재시도를, `journal.mjs`는 SQLite 기록과 복구를 담당합니다. `tests/fixture.mjs`의 두 계정은 테스트에서 생성한 Ed25519 키입니다. 합의·브리지·체인 조회·Walrus 인코더와 결제에는 테스트 대역을 씁니다. 이 파일들을 온체인 계약으로 배포할 수 없습니다.

**실결제 전 검증 조건**에는 실제 mint와 견적 정책, 제3자가 검증할 수 있는 자금 이동 및 환불 증명, 검증자·저장 노드 구성, 미보관 데이터 복구, 실제 Walrus 비용과 만료 시나리오, 온체인 금고의 중복 지급 방지와 독립적인 계약 보안 검토가 포함됩니다.
