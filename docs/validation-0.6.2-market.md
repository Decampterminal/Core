# JUP/USDC 실시간 체결과 오프라인 복구

**Afterbell 0.6.2에서 두 번 모두 통과했습니다.** 2026년 12월 13일 Linux x64에서 패키징된 Electron 앱을 서로 다른 임시 프로필로 실행했습니다. 각 실행에서 실제 거래를 수신한 뒤 앱을 완전히 종료하고 네트워크를 차단한 새 프로세스로 같은 프로필을 열었습니다.

| 확인 항목 | 첫 번째 실행 | 두 번째 실행 |
| --- | ---: | ---: |
| 체결 시각(UTC) | 03:40:00 | 03:40:39 |
| Solana 슬롯 | [480860076](https://explorer.solana.com/tx/3HTSVLXRfs1hvnxzHmJ7GRJp2T15c5BUsj3h4Q6DPWQpZt7oexhL4bN5r4MDC5BCfdNT1RxC1Rg54tk8sXk7D8Ze) | [480860261](https://explorer.solana.com/tx/5FfS4JnSwF2wca3Pt9Ma6AWe4zD6tmVuwqKuGKCd5Hzakqp1g9Hh1r35kQqjhSjZTVKGnmvS31UKwWevYcU7yRe5) |
| 매도 수량(JUP) | 1.625633 | 296.231484 |
| 거래액(USDC) | 0.327691 | 59.635501 |
| 앱 표시 단가(USDC) | 0.20158 | 0.20131 |
| 복구한 15분봉 | 96 / 96 | 96 / 96 |
| 캐시의 JUP 거래와 메인넷 대조 | 4 / 4 | 8 / 8 |
| 재시작 전후 SQLite 비교 | 바이트 일치 | 바이트 일치 |

## 확인 방법

1. Solana 공용 소켓 `api.mainnet-beta.solana.com`에서 Orca 풀의 확정 알림을 받았습니다. 앱이 `Live`로 표시한 거래의 서명과 슬롯을 기록했습니다. `Recent`, `Snapshot`은 이 조건을 충족하지 않습니다.
2. 시세 갱신을 중단한 뒤 체결 행에서 해당 캔들로 이동했습니다. `afterbell-markets`의 `candles.sqlite`에서 실제 거래, 체결별 수량·방향과 연속된 15분봉 96개를 읽었습니다.
3. 앱을 종료하고 같은 프로필로 새 프로세스를 실행했습니다. Playwright의 오프라인 설정을 시작부터 적용했고, 이번 실행에서는 Linux Landlock으로 재시작한 앱과 자식 프로세스의 TCP 연결도 차단했습니다. `Cached` 상태에서 거래 행, 차트 값, 종가와 SQLite 전체 파일을 비교했습니다. SQLite 무결성 및 외래 키 검사도 통과했습니다.
4. 별도 검사 프로세스에서 PublicNode를 통해 메인넷 제네시스 해시와 각 거래의 서명, 슬롯, 블록 시각, Orca 이벤트를 확인했습니다. JUP 및 USDC 풀 계좌의 거래 전후 잔액 차이를 최소 단위까지 비교했습니다.
5. 두 프로필의 JUP 거래를 추가 대조한 결과 서로 겹치는 3건을 제외한 총 9건이 모두 `finalized`였습니다. 각 프로필의 첫 저장 슬롯부터 관측 거래까지 확인한 구간에 누락되거나 중복된 성공 거래는 없었습니다. 두 번째 구간의 실패 거래 17건은 체결 목록에 없었습니다.

각 실행에서 재시작 직전에 읽은 시세 파일과 오프라인으로 다시 읽은 파일의 SHA-256이 일치했습니다.

| 실행 | SQLite SHA-256 |
| --- | --- |
| 1 | `b8c1a2fa1343d38a391cf3c8c3cc2d42b486a49091f9a434e4aab3a3c1934a09` |
| 2 | `a8dfeefdfab6675b9c3b58d4993e4f507feac514a5d8b8acaeaada8d5ccec423` |

## 다시 실행하기

[빌드 안내](desktop.md#소스에서-다시-빌드)에 따라 실행 파일을 준비합니다. 프로젝트 루트에서 Node.js 24와 설치한 의존성을 사용합니다. Mac은 앱 내부의 `Contents/MacOS/Afterbell`, Windows는 설치된 `Afterbell.exe`의 경로를 넘깁니다.

```sh
npm run check:market-live -- "$APP"
```

이 명령은 실제 시장 활동이 필요한 선택 검사입니다. `npm test`의 고정 표본 3건과 별도로 실행합니다. 앱에서 새로 관측한 체결 한 건을 PublicNode에 `confirmed`로 조회합니다. 인터넷 연결, 공개 RPC의 응답과 차트 이력이 필요합니다. 거래가 뜸하거나 소켓이 중단되어 새 체결을 확인할 수 없으면 검사에 실패합니다. 사용자의 지갑, 주문, 기존 프로필은 사용하지 않습니다.

`test-results/market-*/`에 `online.png`, `offline.png`, 시세 전용 `candles.sqlite`와 검증 결과 `result.json`을 저장합니다. 실행마다 새 임시 프로필을 쓰며 종료 시 해당 프로필을 정리합니다. 기본 검사는 Playwright의 오프라인 모드로 재시작합니다. Linux의 추가 연결 차단과 두 표본 구간의 전체 거래 확정 대조는 이번 실행에서 더 확인한 항목입니다.

이번 검사는 같은 기기의 정상 저장본에서 재시작하는 경우를 다룹니다. 장기적인 체결 무누락, 운영용 Helius 연결이나 실제 Mac·Windows 설치에 대한 보장은 포함하지 않습니다. Mac 두 종류와 Windows 설치 파일에 들어 있는 공통 앱 코드의 SHA-256은 검사한 Linux 앱과 같은 `e02207b00342c6067092a575d7157c7b69fc28492f8931f889dcc242612900fb`입니다.
