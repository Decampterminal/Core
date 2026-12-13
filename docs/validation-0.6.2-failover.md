# 예비 RPC 자동 전환 검증

Afterbell 0.6.2를 Linux x64에서 실행해 2026년 12월 13일 UTC에 확인했습니다. **설치판이 첫 소켓 연결에 실패한 뒤 사용자 조작 없이 예비 소켓으로 실제 JUP/USDC 체결을 받았습니다.** HTTP는 설치판과 같은 요청 모듈에서 첫 응답을 429로 설정해 검증했습니다. Helius 운영 키는 사용하지 않았습니다.

## 실제 실행 결과

`npm run check:candidate`에서 [자동 검사 178개](validation-0.6.2.md#자동-검사)를 모두 통과했습니다. Mac용 두 빌드와 Windows용 한 빌드의 앱 코드가 Linux에서 실행한 코드와 일치했습니다. 아래 설치판 전환 검사는 이 집계와 별도로 실행했습니다.

| 항목 | 결과 |
| --- | --- |
| 첫 소켓 | 03:46:56.011에 테스트 전용 로컬 서버가 TLS 연결을 끊었습니다. |
| 예비 소켓 | `api.mainnet-beta.solana.com`에서 받은 [슬롯 480862188의 거래](https://explorer.solana.com/tx/37EByzk3Xvr8NzdfgmBaqJdBbNLuL3fCNbh6XdaSF3ppKtKB5ir2iueg3uLqBtVqRetUQPgzM6LD2ABLZB2msDH4)가 03:47:34.296에 `Live`로 표시됐습니다. |
| 체결 대조 | 7.857739 JUP 매수, 1.576153 USDC 지불. 거래 서명, 슬롯, 블록 시각, Orca 이벤트와 두 풀 계좌의 잔액 변화를 대조했습니다. |
| HTTP | 기본 호스트의 모의 429 이후 동일한 `getTransaction` 요청을 `solana-rpc.publicnode.com`에서 처리했습니다. 후속 `getBlockTime`도 같은 예비 호스트에서 성공했습니다. 두 응답 모두 HTTP 200이었습니다. |
| 오프라인 | 프로세스를 종료한 뒤 같은 임시 프로필을 오프라인으로 열었습니다. 거래 행과 15분봉 96개가 복구됐고 재시작 전후 SQLite 파일이 바이트 단위로 일치했습니다. |

첫 연결 중단에서 체결 확인까지 38.285초가 걸렸습니다. 이 시간에는 새 거래가 발생하기까지의 대기 시간도 포함됩니다.

별도의 `npm run check:public-rpc` 진단에서 PublicNode의 거래 조회는 성공했습니다. PublicNode 소켓에서 구독 세 건을 모두 확인하지 못해 `DEGRADED`가 표시됐습니다. Solana 공용 소켓에서는 세 거래 풀을 모두 구독했습니다.

## 전환 전후 거래 대조

추가로 PublicNode에서 `finalized` 상태를 다시 조회했습니다. 첫 저장 슬롯 480861980부터 위 거래까지의 성공 거래 4건이 SQLite에 각각 한 번씩 있었습니다. 실패 거래 2건은 저장되지 않았습니다. 이 결과는 아래 관측 구간에 한정됩니다.

| UTC | 슬롯 | 매수 수량(JUP) |
| --- | ---: | ---: |
| 03:46:47 | 480861980 | 2.763442 |
| 03:46:49 | 480861985 | 0.159702 |
| 03:47:03 | 480862048 | 0.778822 |
| 03:47:33 | 480862188 | 7.857739 |

시세 캐시의 SHA-256은 `493e30d1c21143c0cca2d5544d78b0ef0a18fa4de3d2cb0b8c7b09de8913f3ed`입니다.

## 실행 방법

[패키징된 앱](desktop.md#실행-검사)과 Node.js 24 프로젝트 환경에서 실행합니다. `APP`에는 Mac의 `Afterbell.app/Contents/MacOS/Afterbell` 또는 설치된 Windows의 `Afterbell.exe` 경로를 지정합니다.

```sh
npm run check:operations
npm run check:rpc-failover -- "$APP"
```

- `check:operations`는 외부 연결 없이 HTTP 시간 초과·503·잘못된 응답·전체 장애와 복구, 활성 소켓 단절, 이전 소켓의 늦은 알림, 구독 일부 누락과 재시도 중단을 확인합니다. 대기 시간은 가상 타이머로 검사합니다.
- `check:rpc-failover`는 [로컬 장애 재현 코드](../ops/failover.mjs)를 [설치판 검사](../desktop/market-smoke.mjs)에서만 사용합니다. 테스트용 앱 프로세스에서 운영 키를 제외하고 첫 소켓 주소를 루프백으로 지정합니다. 로컬 서버의 연결 중단과 실제 예비 호스트의 `Live` 거래가 순서대로 확인돼야 통과합니다. 예비 HTTP 요청은 기본 호스트의 인증 정보 없이 실제 PublicNode로 나갑니다.
- 결과는 `test-results/market-*/result.json`의 `failover.socket`과 `failover.http`에서 확인합니다. 같은 폴더에 전환 후 화면, 오프라인 화면과 시세 전용 `candles.sqlite`가 남습니다. 검사는 사용자 프로필, 지갑, 앱 배포 설정을 변경하지 않습니다.
- 해당 명령은 새 거래가 필요한 온라인 검사입니다. 이번 실행에서 추가로 수행한 관측 구간 전체의 확정 거래 대조와 Linux의 오프라인 TCP 차단은 별도 검증입니다.

운영 Helius 인증 및 도메인 검사는 [운영 설정](operations.md)에 따라 별도로 실행합니다. 이 자료는 Helius 실서비스 장애나 Mac·Windows 실기기 실행을 검증하지 않습니다.
