# Afterbell 0.6.4 출시 후보 검증

2026-12-13 UTC에 Linux x64에서 실행했습니다. [작업 화면 편집](desktop.md#작업-화면-편집)과 별도 채팅 창, 이전 버전의 저장 데이터 복원, 실제 시세 수신을 확인했습니다. 현재 결과는 내부 평가용입니다.

## 작업 화면

- 차트, 시세 목록, 체결, 위젯과 채팅을 카드 테두리와 모서리 효과 없이 한 화면에 배치합니다. 우클릭 메뉴에서 네 방향에 새 영역을 넣거나, 영역을 바꾸거나 닫을 수 있습니다. 모서리를 끌어 분할하고 제목을 끌어 이동하거나 서로 바꿉니다. 영역 사이 손잡이로 크기를 바꿉니다.
- 창 크기마다 가능한 공간 안에서 나눈 비율을 유지합니다. 최소 크기가 필요한 영역이 많으면 작업 화면 안에서 스크롤합니다. 창 전체의 가로 넘침과 구별해 검사했습니다. 모바일 브라우저에서는 하단 **Markets** 페이지의 **Layout → Edit areas**로 조작합니다.
- 채팅 제목을 창 밖으로 옮긴 뒤 별도 창에서 서명 메시지를 보냈습니다. 원래 화면의 가장자리로 끌거나 **Dock chat**을 누르거나 운영체제의 닫기 버튼을 눌렀을 때 초안과 대화가 원래 창으로 돌아오는지 확인했습니다. 분리창에서는 데스크톱 RPC 설정과 Node.js 연동 객체를 접근할 수 없고 `window.opener`는 `null`입니다. 앱을 다시 시작하면 채팅은 안쪽에 열립니다.
- 실제 앱과 같은 코드로 Linux Electron 창 두 개를 띄워 드래그와 복귀를 확인했습니다. 메인 창을 780px로 줄여도 별도 채팅 창과 데스크톱 배치가 유지됩니다. 독립 창으로 꺼내는 기능은 채팅에 제공됩니다.
- 같은 임시 프로필에 0.6.3과 0.6.4 실행 파일을 차례로 실행했습니다. 넓은 시세 위젯, 채팅 가로 비율 37.22%, 차트 세로 비율 61.80%, 서명 및 삭제 기록과 SQLite 해시가 유지됐습니다. 새 메시지를 추가하고 재시작한 뒤에도 서명된 게시물 두 건과 삭제 한 건을 확인했습니다.

## 자동 검사

새 폴더에 소스와 후보 파일을 준비하고 고정된 의존성을 설치한 다음 `npm run check:candidate`를 실행했습니다. Node.js 96개와 Chromium 125개, 총 221개가 통과했습니다. Chromium의 핵심 검사 46개는 이 수에 포함됩니다. 건너뛰거나 재시도한 브라우저 검사는 없었습니다.

| 검사 | 통과 |
| --- | ---: |
| 데스크톱 | 44 / 44 |
| 운영 설정 | 17 / 17 |
| 정적 사이트와 배포 준비 | 3 / 3 |
| Solana | 3 / 3 |
| 채팅과 묶음 처리 | 23 / 23 |
| 프로토콜 | 6 / 6 |
| 브라우저 | 125 / 125 |

- 설치 파일 검사기의 Python 회귀 테스트 9개와 실제 패키지 3개 무결성 검사도 통과했습니다. 프로젝트 원본에서 `npm run check:ui -- tests/workspace.spec.js tests/markets.spec.js tests/connection.spec.js`로 다시 확인한 49개는 위 125개에 포함됩니다.
- 별도 Electron 검사로 채팅 복귀, 사용자 세 명의 직접 연결과 전자서명, 개별 연결 해제, 손상된 사본과 암호화 백업 복원, 사용자 위젯 업데이트와 되돌리기를 확인했습니다. GitHub 업데이트와 키 저장소에 사용한 RPC 설정 검사는 격리된 시험 응답을 사용했습니다. 아래 표의 체결은 실제 메인넷에서 받았습니다.
- 기기 검사 ZIP을 풀어 `check:workspace`를 Linux 빌드에 연결해 통과시켰습니다. `check:device`는 대상 운영체제가 달라 `blocked`를 반환했습니다.

## 실시간 시세

Solana 메인넷 JUP/USDC 풀 `4Ui9QdDNuUaAGqCPcDSp191QrixLzQiLxJ1Gnqvz3szP`의 체결을 받고 별도 PublicNode 요청으로 거래와 블록 시각을 다시 확인했습니다.

| 실행 | 체결 | 오프라인 재시작 |
| --- | --- | --- |
| 기본 연결 | [슬롯 480903836](https://explorer.solana.com/tx/4tRiz6D4WqARn9bBry7GRugfrs6cLWtPL92mgFuyujjBma6SA1GHdGTf3yv1v7ANFatYumz2Uan1j2iPtZDQBooY) 매수 153.566264 JUP, 31.842232 USDC | 15분 봉 96 / 96 |
| 예비 연결 | [슬롯 480903949](https://explorer.solana.com/tx/3eG6tTEjk6FjfpmEuM7oNKRPfWcKieaYtxgg5hvhpEPEwMnRMokQmFxWvCpQoWmXENbbwF63SDKg4wsTci33wgNt) 매도 0.045278 JUP, 0.009388 USDC | 15분 봉 96 / 96 |

로컬에서 첫 소켓을 끊자 예비 소켓인 `api.mainnet-beta.solana.com`에서 새 체결이 수신됐습니다. 첫 HTTP 요청에 429 응답을 모의한 뒤 PublicNode에 실제 거래와 블록 시각을 요청해 모두 200을 받았습니다. 두 실행 모두 프로세스를 종료한 다음 TCP 연결을 차단하고 Chromium 오프라인 모드로 다시 시작했습니다. 마지막 체결과 SQLite의 SHA-256이 재시작 전과 일치했습니다.

실행 화면의 JUP 차트에는 검증된 이력을 복원한 뒤 수신한 체결이 포함됩니다. BONK처럼 일부 구간만 수신된 차트는 **Partial**로 표시합니다. 별도 창의 메시지와 초안은 검사용 프로필에서 작성했습니다. 새 설치에 포함되지 않습니다.

## 랜딩 페이지

홈, Docs, 다운로드, 위젯 목록, 위젯 가이드를 배포용 응답 헤더와 함께 로컬에서 열었습니다. 320, 390, 1440px에서 내부 링크 53곳, 로컬 Roboto, 제목, 이미지를 검사했습니다. 페이지 15개 조합에서 가로 넘침과 한 줄의 버튼 상단 차이는 0px였고 주요 버튼은 최소 44px 높이였습니다. 오프라인 다운로드 화면에서 세 파일을 선택해 SHA-256을 확인했습니다. 이 과정에서 파일 업로드 요청은 0건이었습니다.

배포용 ZIP은 설치 파일까지 포함해 35개 파일, 396,234,965바이트입니다. SHA-256은 `d4abc525708df1b2eec8963c05f2eea1a13c9b47cbbd36ed627efba60f1dff00`입니다. 정적 파일만 담긴 ZIP은 32개 파일이므로 같은 폴더에 세 설치 파일을 추가해야 합니다.

## 설치 파일

| 파일 | 바이트 | SHA-256 |
| --- | ---: | --- |
| Afterbell-0.6.4-macOS-arm64.zip | 121,197,042 | `a23563136a2d57c95b9537a963a59e9931508fe96d509b37890ed6daf25517c2` |
| Afterbell-0.6.4-macOS-x64.zip | 127,164,740 | `ff6f265e4837c6652f77e9e27bd5e0bec2649c42ae223cd4d3bf6a3cfaf6d3dc` |
| Afterbell-0.6.4-Windows-x64-Setup.exe | 146,750,384 | `d656d62444f4a53568b4904421aec0e562e1973644acc0d65714eea8f3ffa1ec` |

macOS는 `shasum -a 256 <경로>`, Windows는 PowerShell의 `Get-FileHash -Algorithm SHA256 <경로>`로 확인합니다. `npm run check:packages`는 [버전 목록](../landing/releases.json)과 내부 실행 파일의 아키텍처, 앱 코드를 검사합니다. 세 설치 파일에서 추출한 `app.asar`의 SHA-256은 모두 Linux에서 실제 실행한 `a9ed3e778cd8f23d66fca7feef909393a2fa96412035a28337c6d4568d1d4f93`과 같습니다.

`Afterbell-0.6.4-from-0.6.3.zip`을 풀면 동일한 후보 파일을 복원할 수 있습니다. `python3 restore.py <0.6.3-원본-폴더> <새-폴더>`로 원본을 보관한 기종만 복원합니다. 세 기종을 각각 복원해 파일과 해시 확인용 파일이 모두 처음 만든 것과 바이트 단위로 일치하는지 비교했습니다. 복원한 파일을 소스와 함께 검사하려면 `desktop/dist`에 두거나 `AFTERBELL_RELEASE_DIR`을 해당 폴더로 지정합니다.

## 공개 전 조건

- macOS 앱은 임시 서명 상태입니다. [Apple Developer ID 서명과 공증, Windows 게시자 서명](signing.md)을 마친 뒤 새 파일의 해시를 다시 검증해야 합니다.
- Apple silicon Mac, Intel Mac, Windows x64에서 [직접 설치와 업데이트](device-checks.md) 및 `check:workspace` 실행이 남아 있습니다. Linux 결과는 이 세 기기에서의 설치 결과를 보증하지 않습니다.
- [운영 도메인과 전용 RPC](operations.md) 적용, 외부 서비스로의 공개 배포는 진행하지 않았습니다.
