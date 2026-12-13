# Afterbell 결제와 공개 채팅 보관

**개발·검증용 소스입니다. 실자금을 넣지 마세요.** 현재 Move Reserve는 동결된 채 유지되며 인출하거나 보관료로 쓸 수 없습니다. 기존 무료 앱, 개인 기록, 위젯과 결제 작업자는 분리되어 있습니다.

## 개발 환경

프로젝트 루트에서 Node 24로 다음 명령을 실행합니다.

```sh
npm ci
npm --prefix contracts ci
npm run check:contracts
npm run check:protocol
```

Rust는 `contracts/solana`에서 `cargo test`, Sui CLI는 `contracts/sui`에서 `sui move test`로 검사합니다. 배포 전에는 별도 Solana SBF 빌드, 테스트 원장 실행과 권한 검토가 필요합니다.

## 결제 순서

1. `runtime/payments.mjs`의 `openPaidRoom({policy,validators,shards,database,ports})`로 원장을 엽니다. 정책은 기존 프로토콜 설정에 solanaVault와 walPackage를 추가합니다. chainId는 Solana 제네시스 해시, walChainId는 Sui 체인 식별자입니다. 운영자, 금고 주소, 민트, 패키지, WAL 타입과 단가를 외부에서 고정합니다.
2. `pay({ledger,policy,connection,input,submit})`에 결제자 payer, 원본 SPL 계정 source, 수혜자 wallet, 32바이트 소문자 16진수 requestId와 최소 단위 bigint netTokens를 전달합니다. 요청 번호를 전송 전 보관하고 재시도 시 그대로 씁니다. submit은 지갑에서 검토 후 충전 명령을 서명·전송하고 txSignature와 instructionIndex를 반환합니다.
3. [스왑·브리지 설정](BRIDGE.md)에 ledger, validators, observers를 더해 paymentWorker를 만듭니다. `await worker.run({txSignature,instructionIndex})`는 지정한 횟수까지 진행합니다. 응답 유실 시 동일 DB와 식별자로 재개합니다. 조회가 필요한 상태에서 다시 송금하지 않습니다.
4. 검증자마다 독립 RPC로 `attest({connection,sui,policy,privateKey},target)`를 실행합니다. observers는 이 호출을 중계하는 함수 배열입니다. 검증자 개인 키는 각 노드에만 둡니다. Solana 서명자·명령·PDA와 Sui 불변 객체의 타입·금고·입금 해시·수혜자·수량·잔액을 확인합니다. 등록된 Ed25519 키 4개 이상 중 2/3 초과 서명이 필요합니다. 이는 검증자 신뢰 방식으로 체인 라이트 클라이언트 증명은 제공하지 않습니다.
5. [메시지 순서](ORDER.md)와 [공개 보관](STORAGE.md)을 연결합니다. 등록·지급 증명 어댑터는 기존 protocol/vault.mjs의 별도 포트입니다. 인증된 등록 없이 보관 작업을 시작하지 않습니다.

## 검증 범위

기존 테스트 250개와 신규 Node 테스트 13개, Rust 입력 검증 1개, Move 4개를 로컬에서 통과했습니다. 외부 체인은 로컬 응답으로 대체했습니다. 실제 전송, 운영자 지갑 정책, 브리지 정산 조회, 합의 노드 통신망, 실서비스 보관·갱신과 보상은 검증하지 않았습니다. 유료 기능은 설치판에 기본 활성화하지 않았습니다.
