# Afterbell 0.3.1 시세·차트 검증

2026년 12월 12일 UTC에 Linux x64에서 실행한 테스트 빌드입니다. 공개 배포, 지갑 연결, 주문 전송이나 자금 이동은 하지 않았습니다.

## 자동 검사 102개 통과

| 검사 | 통과 |
| --- | ---: |
| Playwright UI와 데이터 | 78 |
| 실제 Solana 트랜잭션과 풀 잔액 대조 | 3 |
| 채팅 코어 | 10 |
| 충전과 백업 프로토콜 모델 | 6 |
| 데스크톱 경로와 구독 정책 | 4 |
| 설치 파일 누락 및 변조 거부 | 1 |

한 번에 실행하던 프로세스가 종료되어 Playwright 검사를 다섯 묶음으로 나눠 다시 실행했습니다. 결과 파일을 합쳐 원래 목록의 파일명, 줄 번호와 제목을 대조했습니다. 78개 모두 한 번씩 통과했고 건너뛰거나 재시도한 검사는 없습니다. 이 중 차트와 시세 검사는 26개입니다. 별도로 지정한 핵심 UI·데이터 시나리오 26개도 78개에 포함됩니다.

각 묶음은 다음 명령에서 `N`을 1에서 5까지 바꿔 실행했습니다. 묶음별로 보고서를 다른 경로에 저장했습니다.

```sh
npm run check:ui -- --workers=1 --fully-parallel --shard=N/5 --timeout=90000 --forbid-only --fail-on-flaky-tests --reporter=list,blob
```

전체 검사 방법은 [출시 절차](release.md)에 있습니다. 실제 메인넷 표본은 `npm run check:solana`로 따로 확인합니다. 아래 수동 대조와 패키징한 앱 실행 검사는 102개에 더하지 않았습니다.

## 실시간 체결 확인

패키징한 Electron 앱에서 지갑 로그인 없이 JUP/USDC 15분봉 96개를 불러왔습니다. RPC로 최근 거래를 조회한 뒤 Solana 메인넷 WebSocket의 새 체결을 받자 상태가 **Recent**에서 **Live**로 바뀌었습니다. **Markets → Trades**에서 체결을 선택해 해당 봉과 거래량을 확인했습니다. 네트워크를 끄고 새로고침한 다음 **Cached** 상태에서 같은 차트와 체결 링크를 확인했습니다.

| 확인한 항목 | 관측값 |
| --- | --- |
| [메인넷 거래](https://explorer.solana.com/tx/5cHPn1jCmmiFKzsdSodtCFHViMnJnz3Y9fFhJZHzPyreigCWrgoaMCw9Za4nks7MMJvMsTaKMx1633CKGQxDD7gW) | 슬롯 480779286, 22:50:43 UTC |
| [Orca 풀](https://www.geckoterminal.com/solana/pools/4Ui9QdDNuUaAGqCPcDSp191QrixLzQiLxJ1Gnqvz3szP) | JUP / USDC |
| 매도 수량 | 146.798153 JUP |
| 거래액 | 29.612687 USDC |
| 표시 단가 | 0.20172 USDC |

같은 서명을 [getTransaction](https://solana.com/docs/rpc/http/gettransaction)으로 다시 조회했습니다. 트랜잭션의 성공 여부와 서명을 확인하고 내부 SPL 토큰 전송 수량을 두 자산 각각의 체결량과 대조했습니다. 브라우저에서 직접 연 단일 HTML에서도 같은 거래가 표시됐습니다. BONK와 PYTH에서도 실제 과거 봉 응답을 확인했습니다.

`npm run check:solana`로 위 JUP 거래와 [BONK 체결](https://explorer.solana.com/tx/5eRjEbQue64xxQzJUfqBLByyFZbBBmyBbxVavQLPpNLjz18gew1Y3E1iGknHcQ6jdznzhGbCCPWqpU1X1LEcgpUh), [PYTH 체결](https://explorer.solana.com/tx/3GcmQJjsVFo7cpnxuPiU1CLx3NhvZMbF4u4ya4huzGpb2t16s9XDnS9qMWrcCW9RC37BCgFeUpxtizS3QgLpQPUo)을 각각 다시 조회했습니다. 세 거래 모두 매도였으며 기준 토큰과 USDC 풀 계좌의 잔액 증감이 파싱한 수량과 일치했습니다. 매수 방향과 뒤집힌 풀의 양방향 처리는 고정된 이벤트로도 검사했습니다.

## 동작 범위

- 앱은 JUP, BONK, PYTH의 지정된 Orca 풀을 각각 구독합니다. 다른 거래소나 유동성 풀의 가격은 합산하지 않습니다.
- [Solana 로그 구독](https://solana.com/docs/rpc/websocket/logssubscribe)의 `confirmed` 단계에서 받은 체결은 이후 수정될 수 있습니다. 라이브 가격과 진행 중인 봉의 거래량은 잠정치입니다.
- 최근 50개 체결을 표시합니다. 네트워크 단절 시 활성 풀의 최근 서명 64개를 조회하고 최근 3분 이내 트랜잭션을 회당 최대 6개 확인합니다. 장기 단절이나 거래가 몰리는 상황에서는 개별 거래 기록에 공백이 남을 수 있습니다.
- SQLite에는 풀별로 트랜잭션을 512개까지 저장합니다. 0.3.0 캐시는 남아 있던 마지막 체결만 읽고 매수·매도 방향을 추측하지 않습니다.
- 차트의 시각과 기간은 UTC 기준입니다. 가격·거래량은 선택한 풀 기준이며, 신뢰할 만한 과거 봉을 불러올 수 없는 구간은 빈 상태 또는 **Partial**로 표시합니다.

## 실행 검사

Linux에서 앱의 공통 실행 코드를 검사했습니다. 별도의 임시 프로필에 키와 대화를 복원했고 오프라인 재시작 후 위젯을 확인했습니다. 두 앱 프로필의 직접 연결, 양방향 전송 및 서명된 삭제도 검사했습니다.

브라우저에서는 실제 체결을 받은 뒤 320×568, 390×844, 568×320 화면의 차트와 거래 목록을 측정했습니다. 세 크기 모두 가로 넘침이 없었습니다. 좁은 화면의 수량은 반올림해 표시합니다. 원거래는 각 행의 화살표에서 열 수 있습니다.

## 설치 파일 검사

세 설치 파일을 로컬 다운로드 페이지에서 끝까지 받아 크기와 SHA-256을 대조했습니다. Mac ZIP 두 개는 CRC, CPU 아키텍처, 실행 권한, 서명 리소스 해시, 프레임워크 링크를 확인했습니다. Windows 설치 파일은 NSIS 무결성과 x64 실행 파일, 제거 프로그램을 확인했습니다. 세 패키지의 `app.asar`는 메인넷에서 실행한 Linux 앱과 바이트 단위로 일치했습니다.

공통 앱 SHA-256은 `64034e8b8c0b4d70db5a5bc57660219b1d7bc14373d386c97e9fca81f5fdfc21`입니다. 플랫폼별 설치 파일은 [버전별 해시 목록](../desktop/releases.json)에서 확인할 수 있습니다.

공개 배포 전에는 [출시 절차](release.md)에 따라 Mac에서 Developer ID 서명과 공증을 하고 Windows 게시자 서명을 추가해야 합니다. 이번 Mac 패키지는 Linux에서 만든 임시 서명본입니다. Electron의 Mac 프레임워크에는 ASAR 무결성 다이제스트가 삽입되지 않았습니다. Windows 설치 파일에는 게시자 서명이 없습니다. 두 운영체제의 실기 설치와 실행은 확인하지 않았습니다.
