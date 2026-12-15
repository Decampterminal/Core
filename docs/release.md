# decamp 데스크톱 출시 절차

[공개 다운로드](https://terminal.decamp.lol/download)의 세 설치 파일을 [배포 버전표](../desktop/releases.json)와 대조합니다. 실제 파일명과 실행 파일에는 `decapm`을 사용합니다. 아래 패키지 검사는 지갑의 거래 권한을 요청하지 않습니다.

[설치판 채팅 검증](validation-0.6.1.md)에서 신규 설치, 업그레이드, 시안과의 피어 연결 및 패키지 확인 범위를 볼 수 있습니다. 방을 빌드할 때 시안 모듈이 설치판에 들어가면 중단합니다. 패키징 직전에도 설치판 버전과 시안용 표시의 유무를 확인합니다.

[운영 RPC](operations.md)에서 Helius 설정과 연결 확인 명령을 확인하세요.

## 설치와 데이터 이전

- [설치와 백업](desktop.md)에서 운영체제별 파일과 기기 이전 방법을 설명합니다.
- 전체 채팅은 **Global → Join global**에서 별도 초대 없이 읽습니다. 모든 공개 글과 주소는 외부 참여자가 보관할 수 있습니다.
- 로컬 기록을 직접 공유할 때는 참여자 모두 같은 버전으로 업데이트하고 새 초대 코드를 교환하세요. 각 연결에서 양쪽이 전체 본인 기록 공유에 서명해야 동기화가 시작됩니다. 같은 네트워크에서 먼저 시도하세요.
- 이전 기기에서 작성을 멈춘 뒤 로컬 키와 대화를 `.abmove` 하나로 옮길 수 있습니다. 이전 파일 암호와 기존 키 암호가 모두 필요합니다. 구버전의 키 JSON과 `.abchat` 조합도 지원합니다. 서로 다른 기록이 생겼다면 양쪽을 보관하세요. 충돌한 기록은 자동으로 합치지 않습니다.
- 이전 버전으로 되돌릴 때는 업그레이드 **전** 별도로 복사해 둔 프로필로 돌아갑니다. 0.2.0은 신규 메시지 형식을 읽을 수 없습니다. 새 프로필과 그 이후의 대화 내보내기를 먼저 보존하세요.
- [검증 범위](chat-core.md)와 [토큰·Walrus 모델](../protocol/README.md)을 확인하세요. 외부 보관이나 자동 과금은 이루어지지 않습니다.

## 개발 환경과 검사

Node.js 24, Python 3 가상 환경, Playwright Chromium을 사용합니다. Python API 의존성은 기존 웹 데모 테스트에 사용합니다. 패키지 검사는 7-Zip 실행 파일이 필요합니다. 기본 명령이 `7z`가 아닌 경우 `SEVENZIP` 환경 변수에 경로를 지정합니다.

```sh
npm ci
npm ci --prefix desktop
python3 -m pip install -r server/requirements.txt
npx playwright install chromium
npm run build:room
npm run check:chat
npm run check:chat-batch
npm run check:protocol
npm run check:desktop
npm run check:operations
npm run check:ui -- --workers=1 --timeout=90000 --forbid-only --fail-on-flaky-tests
```

`npm run build:room`이 브라우저 시안과 설치용 HTML을 각각 생성합니다. `desktop/room.html`은 단일 파일 검토용으로도 열 수 있습니다. 브라우저에서 여는 경우 앱 전용 구독 브리지를 사용할 수 없으며 저장 프로필도 분리됩니다. 앱을 빌드하는 방법은 [데스크톱 안내](desktop.md)에 있습니다.

### 전체 자동 검사

`npm test` 또는 `npm run check:all`로 데스크톱, 운영 RPC, Solana, 채팅, 채팅 배치, 프로토콜, UI 검사를 한 번에 실행합니다. 위 개발 환경에서 의존성 설치를 마친 뒤 다음 조건을 확인합니다.

- Windows는 `powershell.exe`, macOS와 Linux는 `pwsh`를 PATH에서 찾을 수 있어야 합니다. 없으면 Windows 설치·게시자 정책 검사 두 개가 빠지므로 데스크톱 검사 수가 기준에 미달합니다.
- 공개 Solana RPC에서 과거 거래 3건을 읽습니다. 운영 키나 지갑은 필요하지 않습니다. 로컬 포트 5273, 8300은 브라우저 검사가 사용합니다.

[검사 실행기](../tests/check-all.mjs)는 Node.js 검사와 Chromium 검사의 결과를 합칩니다. 각 묶음의 검사 수가 기준을 충족하고 모든 케이스가 첫 실행에 통과해야 합니다. 새 테스트도 집계합니다. 건너뛰기, 미완료, 재시도, 예상 실패는 통과로 계산하지 않습니다. `@acceptance` 항목은 브라우저 검사에 포함됩니다.

실행 시 출력된 `test-results/all-*/`에서 전체 항목별 결과와 소요 시간은 `summary.json`, 브라우저 상세 결과는 `html/index.html`과 `playwright.json`에서 확인합니다. 개별 UI 검사는 `test-results/ui/`를 사용합니다. 운영 키 검사, 실제 OS에서의 설치와 서명 검증은 별도 절차입니다.

### 패키징 후 실행 검사

아래 명령에는 패키징된 실행 파일의 경로를 넘깁니다. Mac에서는 `decapm.app/Contents/MacOS/decapm`, Windows에서는 설치한 `decapm.exe`입니다. 테스트는 임시 프로필만 사용합니다.

| 검사 | 확인하는 동작 |
| --- | --- |
| `node desktop/smoke.mjs "$APP"` | 서명, 키·대화 파일 이전, 위젯 설치와 내보내기, 모의 GitHub 업데이트 및 재시작 후 롤백, SQLite 절단과 이중 손상 복구, 오프라인 재시작 |
| `npm run check:workspace -- "$APP"` | 창 밖으로 채팅 분리, 다른 가장자리로 복귀, 이어 쓰기, 재시작 후 배치와 서명 확인 |
| `npm run check:connection -- --require-encrypted "$APP"` | 격리된 응답과 일회용 키로 설정 모달, 취소·저장, 시스템 암호화, 프로세스 종료 후 복구와 초기화 검사 |
| `npm run check:connection -- --require-encrypted --live "$APP"` | 공개 메인넷 HTTPS와 WSS 주소를 위젯에서 직접 설정하고 새 체결과 재시작 후 연결 복원 확인 |
| `node desktop/peer-smoke.mjs "$APP"` | 프로필 3개를 직접 연결해 승인 전 격리, 양방향 전송, 서명 재검증, 삭제, 다른 작성자 글의 전송 차단과 개별 연결 해제 확인 |
| `npm run check:charts-live -- "$APP"` | BTC/USDT 실시간 봉, 공포·탐욕 일별 지수, TradingView AAPL 프레임 격리, 공개 릴레이 두 곳 읽기 전용 구독 및 오프라인 재시작 |
| `npm run check:market-live -- "$APP"` | 실시간 JUP/USDC 거래와 메인넷 기록 대조, 앱 완전 종료 후 오프라인에서 SQLite·체결·15분봉 96개 비교 |
| `npm run check:rpc-failover -- "$APP"` | [예비 RPC 전환](validation-0.6.5.md#실시간-시세) 후 실시간 체결, HTTP 재요청, 재시작 후 캐시 무결성 확인 |

[실제 체결 검사와 실행 결과](validation-0.6.5.md#실시간-시세)를 확인하세요. 외부 시세 검사는 실제 네트워크 및 거래 발생에 의존합니다. `Recent`는 RPC로 조회한 체결이고 `Live`는 소켓으로 받은 체결입니다. 비활성 풀은 `Delayed`로 표시될 수 있습니다. 공용 엔드포인트의 응답 제한과 [Solana의 운영 환경 안내](https://solana.com/docs/references/clusters)를 참고하세요. [Helius 설정과 예비 연결](operations.md)을 확인하세요. 과거 캔들은 GeckoTerminal에서 가져옵니다.

### 플랫폼 확인

[실기기 설치 및 업데이트 검사](device-checks.md)는 [업데이트 기준](../desktop/upgrade-from.json)과 [검사 대상](../desktop/releases.json)의 파일을 그대로 사용합니다. `npm run check:device`가 새 설치, 이전 버전에서 업데이트, 같은 프로필의 재시작과 제거를 확인합니다. 아래 호스팅 러너의 Windows 덮어쓰기 검사는 같은 버전 재설치를 확인합니다.

[수동 실행 워크플로](../.github/workflows/desktop-rc.yml)는 이 프로젝트가 저장소 루트인 경우에 사용합니다. 기본값은 테스트용 빌드입니다. 정식 파일은 [서명과 공증 절차](signing.md)에 따라 `sign`을 선택하고 기본 브랜치에서 실행합니다. 전용 장비에서 서명한 파일을 [GitHub 호스팅 러너](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)로 옮겨 Mac ARM·Intel ZIP 실행과 Windows 설치, 덮어쓰기 설치 및 제거를 검사합니다. 세 플랫폼 검사가 통과하면 패키지 내용과 해시를 대조해 `decapm-signed`를 만듭니다. 자동 공개는 하지 않습니다.

1. Mac은 정식 Developer ID 서명, 공증, 티켓 첨부 후 ZIP을 만듭니다. 추출한 앱의 `codesign --verify --deep --strict`, `xcrun stapler validate`, `spctl --assess --type execute` 결과를 남깁니다. [Electron 서명 안내](https://www.electronjs.org/docs/latest/tutorial/code-signing)와 [Apple 공증 절차](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow)를 따릅니다.
2. Windows는 앱과 설치·제거 프로그램에 게시자 서명과 타임스탬프를 적용하고 [SignTool](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)로 각 파일에 `signtool verify /pa /v`를 실행합니다. 서명자도 확인합니다.
3. 깨끗한 기기에서 설치, 이전 버전에서 업데이트, 다른 기기와 페어링, 로컬 데이터 이전과 제거를 검사합니다. OS의 실행 차단을 우회하지 마세요.

## 배포 파일 준비

`desktop/dist`에 설치 파일 3개를 놓거나 `AFTERBELL_RELEASE_DIR`에 디렉터리를 지정합니다. 기존 후보는 [저장소의 버전표](../desktop/releases.json)를 기준으로 검사합니다. 재검사 중 버전표를 다시 만들면 변경된 파일도 새 기준이 되므로 기존 버전표를 보존하세요. 과거 [0.6.6 검사 기록](validation-0.6.6.md#설치-파일)의 체크섬은 해당 버전에만 적용됩니다.

```sh
npm run build:room
npm run check:package-tests
npm run check:packages
npm run check:candidate
```

1. `check:package-tests`는 임시 파일로 손상, 대상 뒤바꿈, 버전표 및 체크섬 오류, ASAR 내용 변경을 확인합니다.
2. `check:packages`는 압축 해제 전에 세 파일의 버전, 이름, 크기와 SHA-256을 대조합니다. 설치 파일 폴더에 개별 `.sha256` 또는 세 파일용 `SHA256SUMS.txt`가 있으면 함께 대조합니다. 이후 Mac 리소스와 실행 파일, Windows 설치·실행·제거 파일의 형식, 세 앱의 ASAR 내부 해시와 소스 일치를 확인합니다. 공통 ASAR가 있으면 `npm run check:packages -- /path/to/app.asar`로 비교합니다. `npm run --silent check:packages -- --json`은 결과를 JSON으로 출력합니다.
3. `check:candidate`는 패키지 회귀 검사, 전체 자동 검사, 실제 설치 파일 검사를 순서대로 실행합니다. 운영 RPC 연결은 [운영 설정](operations.md)의 `npm run check:production`에서 확인합니다.

새 빌드나 정식 서명으로 설치 파일이 바뀌면 먼저 빌드별 체크섬과 서명 검사를 마칩니다. 검토용 별도 작업 공간에서만 `npm run release:manifest`로 새 버전표를 만들고 `npm run check:packages`를 실행합니다. 이전 해시와 변경 내역을 검토한 뒤 새 버전표를 승인합니다.

## 공개 전 확인

[서명과 공증](signing.md), [기기별 설치 및 업데이트 검사](device-checks.md)를 마친 뒤 승인한 최종 파일의 해시를 버전표와 대조합니다. 새 버전은 수동 설치 방식입니다.

## Cloudflare Pages 배포

0.6.10은 설치 파일을 별도 Pages 프로젝트에서 제공하고 다운로드 페이지가 해당 배포 주소를 참조합니다. 새 버전의 파일 세 개를 모두 내려받아 크기와 SHA-256을 대조한 뒤 다운로드 링크를 전환하세요. 배포 후 [실제 다운로드 페이지](https://terminal.decamp.lol/download), [파일 목록](https://terminal.decamp.lol/releases.json), [체크섬](https://terminal.decamp.lol/SHA256SUMS.txt)이 같은 버전인지 확인합니다.

## R2를 사용하는 경우

`main`에 푸시하면 GitHub Actions에서 macOS Apple silicon, macOS Intel, Windows x64 설치 파일을 빌드하고 각 운영체제에서 실행을 검사합니다. R2 게시 설정을 마친 환경에서는 검증을 통과한 세 파일을 비공개 R2 버킷으로 올리고, 다시 읽어 SHA-256을 확인한 뒤에만 현재 릴리스 목록을 변경합니다. 이후 랜딩은 R2의 릴리스 목록을 읽어 버튼, 파일 크기, 체크섬을 갱신합니다.

GitHub 저장소 변수에 `CLOUDFLARE_ACCOUNT_ID`와 `R2_INSTALLERS_BUCKET`을 설정합니다. 같은 저장소에 비밀 값 `R2_ACCESS_KEY_ID`와 `R2_SECRET_ACCESS_KEY`를 설정합니다. R2 자격 증명은 해당 버킷의 객체 읽기와 쓰기 권한만 사용합니다. Cloudflare Pages의 `INSTALLERS` 바인딩은 같은 버킷을 가리킵니다.

게시 작업은 [Landing 다운로드 페이지](https://decamp-landing.pages.dev/download)와 릴리스 목록에 새 버전의 세 설치 파일이 표시되고, 각 주소가 올바른 파일명과 크기로 응답하는지 확인합니다. 다른 Pages 프로젝트에서는 `LANDING_URL` 저장소 변수에 해당 사이트 주소를 지정하세요.

수동으로 테스트 파일을 게시하려면 GitHub Actions에서 `main` 브랜치를 선택하고 `publish`를 켭니다. 게시 경로에는 임시 서명한 Mac 빌드와 서명하지 않은 Windows 빌드가 올라갑니다. 게시자 서명과 공증이 필요한 배포는 기존 서명 워크플로를 사용합니다.
