# Afterbell 0.6.2 운영 설정 검증

2026년 12월 13일 UTC에 Linux x64 환경에서 확인했습니다. **공개 전환은 보류 상태입니다.** [운영 설정](operations.md)에서 정한 공급자는 Helius이고 대표 도메인은 `afterbell.market`입니다.

| 확인 대상 | 판정 | 확인한 내용 |
| --- | --- | --- |
| Helius 메인넷 | 미연결 | 실행 환경에 `AFTERBELL_HELIUS_API_KEY`가 없어 인증 요청을 보내지 않았습니다. 키 처리 및 장애 전환은 테스트 응답으로 검사했습니다. |
| 대표 도메인 | 미연결 | NS, A, AAAA 조회가 모두 NXDOMAIN이고 [.market RDAP](https://rdap.identitydigital.services/rdap/domain/afterbell.market) 응답은 HTTP 404였습니다. 소유권, 등록 가능 여부와 가격을 보장하지 않습니다. |
| `npm run check:production` | 실패, 종료 코드 1 | 키 누락과 DNS 미연결을 각각 보고했습니다. 외부 HTTPS, 인증서, 실제 배포 목록은 확인할 수 없었습니다. |
| `npm run check:public-rpc` | 예비 소켓 사용 | PublicNode에서 메인넷 거래와 블록 시각을 대조했습니다. 슬롯은 480829069였습니다. 구독 응답 지연 후 Solana 공용 소켓에서 서로 다른 구독 3건을 받았습니다. |
| 패키징된 앱의 실제 체결 | 통과 | Linux Electron에서 JUP/USDC 15분봉 96개를 표시하고 슬롯 480829646의 [실제 거래](https://explorer.solana.com/tx/2Cfq5kguVVpspzbZtdw1NNqh9Tnet1amE6qsjy71FQszFfMTkH7ibDYbRSfkcSyShBBsvTJAZW8vvM6BXujtGPEq)를 `api.mainnet-beta.solana.com`에서 수신했습니다. 재접속 없이 오프라인에서 차트와 동일한 거래를 다시 열었습니다. |

## 자동 검사

예비 RPC 자동 전환 검사 4개를 추가해 기존 174개를 포함한 178개를 확인했습니다. 설치판에서 별도로 실행한 실제 체결 수신과 오프라인 재시작은 [예비 RPC 전환 결과](validation-0.6.2-failover.md)에서 확인할 수 있습니다.

[전체 자동 검사 안내](release.md#전체-자동-검사)에 따라 프로젝트 루트에서 `npm test`를 실행하면 아래 9개 묶음을 한 번에 확인할 수 있습니다. 실행마다 별도 폴더에 `summary.json`과 Playwright 보고서를 만듭니다.

| 검사 | 통과 |
| --- | ---: |
| Playwright UI 및 데이터 | 104 / 104 |
| 데스크톱 정책, 설치·서명 절차 | 23 / 23 |
| RPC, 키 분리, 예비 연결, 도메인 판정 | 16 / 16 |
| 배포용 사이트와 단일 HTML 구분 | 2 / 2 |
| 누락되거나 변조된 설치 파일 거부 | 1 / 1 |
| JUP·BONK·PYTH 메인넷 거래와 풀 잔액 비교 | 3 / 3 |
| 채팅 코어 | 21 / 21 |
| 1,000건 전송과 암호화 이전 | 2 / 2 |
| 토큰과 백업 프로토콜 모델 | 6 / 6 |
| **합계** | **178 / 178** |

Playwright의 인수 검사 46개는 104개에 포함됩니다. 외부 서비스의 운영 전환 여부는 별도로 판정했습니다. GitHub Actions 워크플로 두 개는 저장소의 사용자 지정 러너 설정으로 actionlint 검사를 통과했습니다. 외부 러너를 실행하지 않았습니다.

## 설치 파일과 사이트

- [설치 파일 무결성 검사](validation-0.6.2-packages.md)에서 파일 전체, 배포본 사본, Mac 리소스와 Windows 설치·실행·제거 파일을 확인했습니다. 패키지 회귀 검사 9개는 위 178개와 별도로 실행합니다.
- Mac Apple silicon, Mac Intel, Windows x64 후보 세 개에서 추출한 앱 코드와 Linux 실행에 사용한 코드가 일치했습니다. 공통 `app.asar` SHA-256은 `e02207b00342c6067092a575d7157c7b69fc28492f8931f889dcc242612900fb`입니다.
- Linux의 독립 프로필 3개에서 P2P 서명·동기화와 삭제를 확인했습니다. 암호화된 키와 대화 이전, SQLite 손상 복구, 위젯 업데이트 및 롤백도 통과했습니다.
- 로컬 배포본의 5개 페이지에서 대표 URL과 `og:url`을 검사했습니다. 다운로드 링크 세 개의 파일명과 크기 및 SHA-256을 [버전표](../landing/releases.json)와 대조했습니다. 후보 빌드의 검색 색인 제외 설정은 유지했습니다.

## 남은 작업

Helius 키를 기기별로 설정하고 도메인 소유권과 DNS·TLS를 확보한 후 실제 사이트와 운영 RPC를 함께 검사해야 합니다. 이번 작업에서 유료 플랜 가입, 도메인 구매, DNS 변경과 외부 게시를 진행하지 않았습니다. Mac은 임시 서명 상태이며 Developer ID 서명과 공증이 필요합니다. Windows는 게시자 서명이 필요합니다. 0.6.1에서 0.6.2로의 설치와 업데이트는 [각 대상 기기](device-checks.md)에서 별도로 확인해야 합니다.
