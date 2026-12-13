# decapm development notes

| 작업 | 폴더 |
| --- | --- |
| 랜딩 | [Landing](https://github.com/Decampterminal/Landing) · [로컬 미리보기](landing/preview.html) |
| 컨트랙트·스왑·브리지 | [contracts](contracts/README.md) · [스왑 연동](contracts/BRIDGE.md) |
| Mac 패키징·서명 | [desktop/mac](desktop/mac/) |
| Windows 설치·서명 | [desktop/windows](desktop/windows/) |

두 운영체제는 desktop의 공통 Electron 런타임과 빌드 도구를 공유합니다. 설치 파일은 원본 ZIP에 포함되지 않았습니다. 결제 작업자는 개발용이며 실자금을 넣으면 안 됩니다.


Afterbell은 Mac과 Windows에서 실행하는 **로컬 위젯 트레이딩 앱**입니다. 비트코인, 공포·탐욕 지수, 주식, 지수, 환율, 원자재와 Solana 체결 차트를 원하는 위치에 배치합니다. 전체 채팅방 한 곳에서 티커와 포지션을 공유하거나 로컬 기록을 선택한 상대와 직접 동기화할 수 있습니다.

**[토큰 충전과 1,000건 보관 프로토콜](protocol/README.md)** 은 실제 자금과 분리한 실행 모델입니다. [Solana 지갑 로그인과 메시지 서명](protocol/README.md#지갑-로그인과-메시지-서명)을 지원합니다. [WAL 준비금 배정](protocol/README.md#wal-준비금-발급-조건)을 검증한 충전만 승인하며 [같은 입금의 중복 충전](protocol/README.md#입금-중복-처리-방지)을 차단합니다. [메시지마다 고유 전송권](protocol/README.md#메시지별-전송권-사용)을 배정하고 [같은 작성 요청을 재전송할 때 중복 차감](protocol/README.md#재전송과-중복-차감-방지)을 막습니다. [업로드 등록 전 삭제](protocol/README.md#업로드-전-삭제와-크레딧)는 작성자만 할 수 있고 사용한 크레딧은 환급되지 않습니다. 전송 대기열과 [지갑별 충전량·사용량·잔액](protocol/README.md#지갑별-크레딧-조회)을 SQLite에서 복구할 수 있습니다. `npm run check:protocol`으로 검사합니다. 실제 자동 스왑, 온체인 정산과 Walrus 업로드는 아직 연결하지 않았습니다. 기존 Python API와 다중 서버 화면은 별도 데모입니다.

[크레딧 발급과 차감 규칙](protocol/README.md#크레딧-발급과-차감-규칙)은 Node.js 24에서 `npm run demo:credits`로 확인할 수 있습니다. 임시 SQLite 원장에서 입금 검증, 예약, 전송 확정, 재전송, 삭제와 재시작에 따른 잔액을 보여줍니다.

[중복 결제 방지](protocol/README.md#중복-결제-방지)는 `npm run demo:payments`로 재현할 수 있습니다. 같은 충전 요청 10건, 1,000건 묶음 재등록과 보상 응답 유실 후 재시작을 로컬에서 검사합니다.

[1,000건 묶음 생성과 검증](protocol/README.md#묶음-생성과-검증)은 `npm run demo:batches`로 실행합니다. 등록 전 삭제에 따른 재구성과 위변조 검사를 확인하고 테스트용 공개 키가 포함된 묶음 파일을 내보낼 수 있습니다.

[WAL 금고 정산](protocol/README.md#wal-금고-정산)은 `npm run demo:vault`로 확인합니다. 저장비, 실행자 보상, 잔여 예산과 지급 응답 유실 후 복구를 로컬에서 재현합니다.

## 0.6.6 출시 후보

- 상단의 배치 이름을 눌러 기본 배치 10개를 미리 보고 선택하세요. **Trader desk**는 BTC, 공포·탐욕 지수, 관심 목록, 시장 요약, 세계 시계, 채팅을 각각 독립된 칸에 엽니다. **Single chart**에서 빈틈없이 한 칸씩 구성할 수도 있습니다.
- **Workspace → Add widget**에서 대상과 방향을 골라 한 칸에 위젯 하나를 추가합니다. 같은 차트를 두고 주기를 비교하려면 차트 가장자리를 우클릭하고 **Duplicate area**를 누릅니다. **Save current**로 현재 배치에 이름을 붙일 수 있습니다.

- **Charts** 또는 **⌘ K / Ctrl K**로 [116개 기본 항목](docs/desktop.md#차트-찾기)을 검색하세요. 이 중 50개는 로컬 차트, 54개는 앱 내 TradingView 차트이고 12개는 TradingView에서 엽니다. 목록에 없는 종목은 `EXCHANGE:SYMBOL`로 요청할 수 있습니다.
- **Layout → Layouts**에서 비트코인 원화 비교, BTC 도미넌스, 미국 ETF, 원자재 등으로 전환합니다. 기본 배치는 비트코인과 암호화폐 공포·탐욕 지수, Solana 차트, 시세 목록, 채팅입니다. 기존 사용자의 배치는 유지합니다.
- **Global → Join global**을 선택하면 [전체 채팅](docs/chat-core.md#전체-채팅)에 참여합니다. 로그인 없이 읽고 지갑이나 채팅 키로 서명해 보낼 수 있습니다. 연결이 끊기면 공개 초안을 유지하고, 다시 연결되면 릴레이별로 최근 글을 불러옵니다. 입력창의 **Share position**은 사용자가 입력한 내용을 초안으로 만듭니다. 실제 계좌 연동, 주문 실행, 토큰 결제는 없습니다. 공개 메시지는 다른 참여자와 릴레이에 남을 수 있습니다.

[작업 화면 편집](docs/desktop.md#작업-화면-편집)에서 패널 가장자리를 우클릭해 차트, 체결, 시세, 위젯, 채팅을 원하는 방향으로 나눕니다. 제목을 끌어 자리를 바꾸거나, 채팅을 창 밖으로 꺼내 다른 모니터에 놓을 수 있습니다. 차트를 여러 개 열어도 같은 시세 연결을 사용합니다.

차트·체결 목록·시세 위젯에 마우스를 올리고 톱니바퀴를 누르면 [RPC 설정](docs/desktop.md#rpc와-api-키)을 열 수 있습니다. 공개 RPC, Helius, 직접 지정한 HTTPS·WSS를 선택할 수 있습니다. 한 번 바꾸면 같은 기기의 시세 위젯에 함께 적용됩니다. API 키와 인증 주소는 위젯 JSON에 포함하지 않습니다.

[0.6.6 검증 결과](docs/validation-0.6.6.md)에서 워크스페이스 변경과 검증 범위를 확인할 수 있습니다.

[Mac·Windows 설치 파일 무결성 확인표](docs/validation-0.6.6.md#설치-파일)에 0.6.6 설치 파일 3개의 SHA-256과 기기별 확인 방법을 정리했습니다. `npm run check:packages`로 파일 전체와 내부 앱 코드를 대조할 수 있습니다.

[전체 자동 검사](docs/release.md#전체-자동-검사)는 프로젝트 루트에서 `npm test`로 실행합니다. 0.6.6 기준으로 9개 묶음의 테스트를 실행합니다. 현재 소스의 브라우저 검사 169개에 핵심 검사 46개가 포함됩니다. 배포용 설치 파일 3개와 PowerShell, Chromium, 공개 Solana RPC 연결이 필요합니다.

[운영 설정](docs/operations.md)에서 Helius와 `afterbell.market`을 지정했습니다. 도메인 등록과 운영 키 연결은 아직 확인되지 않았습니다. 설치판은 기기에 API 키가 없을 때 공개 시세 경로를 사용합니다.

[실기기 설치와 업데이트 검사](docs/device-checks.md)는 Apple silicon Mac, Intel Mac, Windows x64에서 0.6.5 → 0.6.6 업데이트 후 대화와 위젯 보존 여부를 확인합니다. [이전 기기 검사 결과](docs/validation-0.6.1-devices.md)에서 실행 범위를 확인할 수 있습니다.

현재 내려받는 파일은 테스트용입니다. [정식 서명과 공증](docs/signing.md)은 전용 Mac과 Windows 환경에서 실행합니다. `npm run sign:desktop`은 검증에 통과한 파일만 별도 경로에 저장합니다.

[채팅 검증 결과](docs/validation-0.6.1.md)와 [출시 절차](docs/release.md)에서 플랫폼별 검사와 서명 전 남은 작업을 볼 수 있습니다. 설치판은 `desktop/room.html`을 내장합니다. 처음에는 빈 방으로 시작하고, 본인과 연결한 상대가 서명한 글만 표시합니다. 새 글은 충전 없이 보냅니다. 예전 서명 기록을 불러와도 모의 잔액과 대기 건수는 표시하지 않습니다. 로컬 채팅 키와 대화를 암호화된 `.abmove` 파일 하나로 [새 기기에 옮길 수 있습니다](docs/desktop.md#새-기기로-옮기기). `frontend/room.html`은 기존 잔액·묶음 처리 동작을 재현하는 브라우저 시안입니다.

## 랜딩 페이지와 Docs

메인 사이트는 [landing/](https://github.com/Decampterminal/Landing)에 있습니다. 앱과 Python API를 실행하지 않아도 독립적으로 열립니다. Node.js 24와 Python 3 환경에서 `npm ci`, `npm run build:landing`, `npm run serve:landing` 순으로 실행하고 [랜딩](http://127.0.0.1:5174/), [Docs](http://127.0.0.1:5174/docs.html), [위젯](http://127.0.0.1:5174/widgets.html), [편집기](http://127.0.0.1:5174/widget-guide.html#editor), [다운로드](http://127.0.0.1:5174/download.html)를 확인합니다.

사이트의 검색 버튼이나 `⌘ K` / `Ctrl K`로 Docs, 위젯 가이드, 템플릿 9종을 찾습니다. [위젯 키트](http://127.0.0.1:5174/templates/Afterbell-widget-kit.zip)에는 스키마, 프롬프트와 로컬 검증기가 들어 있습니다. [업데이트 실습](http://127.0.0.1:5174/widget-guide.html#check-update)에서는 서울 세션 두 버전을 비교하고 데스크톱에서 업데이트와 복구를 따라 할 수 있습니다.

설치 파일 세 개까지 포함하려면 [배포용 빌드 안내](https://github.com/Decampterminal/Landing)를 참고하세요. `npm run release:landing`은 파일 크기와 SHA-256을 모두 확인합니다. `npm run check:landing`은 화면 배치, 검색, 오프라인 편집, 다운로드한 위젯의 설치·업데이트·복구를 검사합니다. [사이트 검증 결과](docs/validation-0.6.0-site.md)에는 전달 파일별 용도와 검증 범위가 있습니다.

## 데스크톱 앱

Mac용 Apple Silicon·Intel 앱과 Windows x64용 설치 파일은 단일 트레이딩 룸을 내장합니다. 로컬 채팅과 위젯을 사용하기 위해 API 서버를 설치할 필요가 없습니다. [설치 파일 선택, 서명 상태, 키 이전, 빌드 및 검증](docs/desktop.md)을 참고하세요.

## 채팅 코어

전체 채팅은 외부 Nostr 릴레이를 사용하고, 기존 로컬 기록의 직접 동기화는 WebRTC를 사용합니다. 웹과 데스크톱은 [같은 코어](chat-core/index.js)를 사용합니다. 여러 상대와 각각 직접 연결하고 양쪽이 공유에 서명하면 내 기록을 동기화합니다. 각 글의 주소를 누르면 본문과 Ed25519 서명을 로컬 SQLite 기록과 다시 대조합니다. [연결 방법과 공유 범위](docs/chat-core.md)를 먼저 확인하세요. 설치 후 `npm run check:chat`으로 코어를 독립 검사하고 `npm run build:chat`으로 브라우저 모듈을 만들 수 있습니다. Playwright Chromium을 설치하면 `npm run check:chat-batch`로 1,000건 전송 도중 중단과 재연결, 서명된 삭제 및 재시작을 확인합니다.

## 기존 다중 서버 웹 데모 실행

Python 3.11 이상이 필요합니다. 프로젝트 폴더에서 API 서버와 프런트 서버를 각각 실행합니다.

### API 서버

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r server/requirements.txt
python server/app.py
```

API 기본 주소는 `http://127.0.0.1:8000`입니다. 라이브 피드 모듈 없이 채팅과 모의 거래를 실행하려면 의존성 설치를 건너뛰고 `python3 server/app.py`를 실행하세요.

### 프런트 서버

별도 터미널에서 실행합니다.

```bash
python3 -m http.server 5173 --bind 127.0.0.1 --directory frontend
```

브라우저에서 [Afterbell](http://127.0.0.1:5173/)을 열면 프런트가 API에 연결합니다. 다른 주소를 쓰는 경우 `frontend/config.js`에 API 주소를 지정하고, API의 `AFTERBELL_FRONTEND_ORIGINS`에 프런트 주소를 쉼표로 구분해 넣으세요.

### UI 및 데이터 검사

Node.js 20 이상과 Python 3.11 이상이 필요합니다. 처음 한 번만 의존성과 Chromium을 설치합니다.

```bash
npm ci
npx playwright install chromium
```

`npm run check:ui-data`는 `@acceptance`가 붙은 핵심 검사 46개를 실행합니다. 서로 다른 테스트가 25개 이상이고 선택한 항목이 모두 첫 실행에 통과해야 성공합니다. 건너뛴 항목이나 `test.only`가 있어도 실패합니다.

| 파일 | 핵심 검사 | 주요 확인 항목 |
| --- | ---: | --- |
| [ui.spec.js](tests/ui.spec.js) | 11 | 모바일 이동, 키보드와 패널 조작, 로그인, 서명 검증, 두 사용자 간 초대와 메시지 교환, 전송 실패 후 재시도 |
| [markets.spec.js](tests/markets.spec.js) | 11 | 체결 목록과 차트 이동, 체결 해석, 중복과 지연 처리, UTC 캔들, 기간별 수치, 브라우저와 서버를 종료한 후 오프라인 복구 |
| [p2p.spec.js](tests/p2p.spec.js) | 2 | 세 프로필의 직접 연결, 개별 해제, 오프라인 복구, 화면 본문 및 저장 서명 변조 감지 |
| [recovery.spec.js](tests/recovery.spec.js) | 2 | 두 사본 동시 손상, 오래된 백업 차단, 여러 작성자의 원자적 복구, 저장 공간 부족 후 재시도 |
| [widget-tools.spec.js](tests/widget-tools.spec.js) | 5 | 위젯 제작, 별도 프로필의 GitHub 설치와 업데이트, 변경 검토와 복원, 독립 복사본, 저장 충돌 |
| [desktop.spec.js](tests/desktop.spec.js) | 4 | 설치판의 빈 방, 구버전 기록과 삭제, 브라우저 시안과 피어 연결, 이전 전송권을 모두 쓴 기록에서 새 글 작성 |
| [landing.spec.js](tests/landing.spec.js) | 3 | 템플릿 9종 설치, 키보드 문서 검색, 예제 ZIP 검사와 오프라인 업데이트·복구 |
| [transfer.spec.js](tests/transfer.spec.js) | 3 | 대화 이전, 잘못된 암호와 파일 변조, 부분 저장 방지, 웹에서 데스크톱으로 이동 |
| [storage.spec.js](tests/storage.spec.js) | 5 | 구 기록 이관, 저장 실패, 동시 쓰기, 저장 차단, 같은 브라우저에서 주소별 기록과 크레딧 분리 |

`npm run check:ui`는 핵심 검사를 포함한 브라우저 테스트를 실행합니다. 320px·390px·521px·641px·1050px·1440px 화면에서 버튼 안쪽 글자 위치, 한 줄 정렬, 터치 대상 크기, 가로 넘침, 헤드라인 위치를 DOM 수치로 검사합니다. 웹폰트를 불러오지 못한 상태와 작은 화면에서의 검색, 모의 공동 매수도 확인합니다. 디자인 기준은 [AGENTS.md](AGENTS.md)에 있습니다.

두 명령은 먼저 단일 HTML을 빌드하고 로컬 프런트 서버(5273), 분리한 랜딩(5274), API(8300), 임시 SQLite를 사용합니다. 외부 지갑과 시세 서비스는 테스트용 응답으로 검증합니다. 전체 결과를 JSON으로 저장하려면 Bash에서 `PLAYWRIGHT_JSON_OUTPUT_FILE=./test-results/ui-data.json npm run check:ui -- --reporter=list,json`을 실행합니다.

### 차트

두 화면은 [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/)를 사용합니다. `npm ci`와 `npm run build:room`을 실행하면 고정된 버전의 라이브러리와 라이선스가 `frontend/vendor/`에 복사되고 `frontend/room.html`이 다시 생성됩니다. 데스크에서는 로컬 ES 모듈을 로드하고 단일 HTML에는 같은 라이브러리를 포함합니다. 빌드 결과를 배포할 때 데스크의 `vendor/` 폴더와 각 화면의 TradingView 출처 링크를 유지하세요.

- 데스크의 채팅 카드, 시장 보드, 토큰 상세창은 모의 가격 이력을 영역 차트로 그립니다. 토큰 상세창에서 포인터나 방향키로 각 값을 확인할 수 있습니다. 화면을 벗어난 카드와 닫힌 상세창은 차트 리소스를 해제합니다.
- 단일 채팅방에서는 풀별 캔들 및 거래량과 24시간 추세를 표시합니다. 차트에서 휠이나 두 손가락으로 확대하고 더블클릭 또는 `0`으로 배율을 초기화합니다. 좌우 방향키는 인접한 봉을, `Home`과 `End`는 처음과 마지막 봉을 선택합니다. `Esc`로 선택을 해제합니다.
- 공통 테마와 소형 차트는 [charts.js](frontend/charts.js), 실시간 차트는 [markets.js](previews/markets.js), 데스크의 가격 탐색과 정리는 [chart-inspect.js](frontend/chart-inspect.js)에서 관리합니다.

### 공통 UI 컴포넌트

기존 데스크와 단일 채팅방은 [ui.js](frontend/ui.js)와 [ui.css](frontend/ui.css)를 공유합니다. `npm run build:room`이 스타일, 스크립트, [티커 이미지](frontend/tickers/README.md)를 단일 HTML에 포함합니다.

| 용도 | 사용 방법 |
| --- | --- |
| 선택 메뉴 | 고유 ID와 접근 가능한 이름을 가진 버튼에 `createSelect(button, [[value, label]], value)`를 연결합니다. 변경은 버튼의 `change` 이벤트로 전달하고 목록은 `setOptions`로 갱신합니다. |
| 모달과 모바일 시트 | 제목을 `aria-labelledby`로 연결한 패널에 `createModal`을 적용합니다. `present()`와 `close()`로 열고 닫습니다. 닫기 버튼에는 `data-close`를 붙입니다. |
| 입력 도구 | `createActionPicker(button, onPick)`는 버튼의 `aria-controls`에 지정한 메뉴를 열고 선택한 값을 전달합니다. |
| 패널 조절 | `createSplitter`에 크기 반영, 저장, 설정 열기 함수를 연결하고 반환된 함수로 방향, 범위와 현재 값을 갱신합니다. `setSlider`로 설정 안의 슬라이더를 동기화합니다. |
| 확인 | `await confirmAction(title, description, action)`은 사용자가 확정해야만 true를 반환합니다. |
| 입력과 피드백 | 폼에 `novalidate`를 설정하고 `validate(form, feedback)`로 안내합니다. 숫자 증감에는 `stepper`, 검색에는 `clearable`, 인라인 안내에는 `message`, 알림에는 `createToast`를 사용합니다. |
| 파일과 표시 요소 | `filePicker`는 파일 선택 버튼과 파일명을 표시합니다. 기기에서 파일을 탐색하는 창은 운영체제가 엽니다. 툴팁에는 `data-tip`, 참여율에는 `meter`, 종목 로고에는 `tickerImage`를 사용합니다. |

## 폴더 구조

| 폴더 | 내용 |
| --- | --- |
| `frontend/` | 반응형 랜딩, 채널과 채팅, 시장 보드, 공동 매수와 거래 기록 화면 |
| `server/` | Python HTTP 서버, SQLite 저장소, 샘플 토큰, 신규 론칭 피드 |

## 데모 사용법

### 서버와 초대

1. 채팅 사이드바에서 **Create server**를 눌러 새 서버를 만듭니다.
2. **Invite crew**에서 초대 링크를 복사합니다. 다른 브라우저에서 링크를 열거나 **Join server**에 링크 또는 코드를 붙여 넣습니다.
3. 서버 선택 메뉴에서 공개 데스크와 참여한 서버를 전환합니다. 채팅, 공동 매수, 거래 활동은 서버별로 표시됩니다.

### 채팅과 모의 거래

1. 첫 화면의 **try a sample mint**를 눌러 주소를 채운 뒤 메시지를 전송하면 토큰 카드가 붙습니다.
2. **Token details**에서 가격, 유동성, 24시간 거래량, 민트 및 동결 권한 샘플을 확인할 수 있습니다.
3. **Paper buy**로 모의 매수를 기록하거나 **Split**으로 기간과 좌석을 정해 공동 매수를 시작할 수 있습니다.
4. **Activity**에서 모의 거래를 확인할 수 있습니다. 메시지와 모의 거래는 로컬 SQLite에 저장됩니다.
5. `#launches`에서는 [PumpPortal](https://pumpportal.fun/data-api/real-time/)이 전달하는 Pump.fun 신규 토큰 이벤트를 표시합니다. 채널을 열면 연결을 시작하고, 이후 들어오는 이벤트부터 표시합니다. 토큰 이름을 누르면 Pump.fun 상세 페이지가 열립니다.

토큰 카드와 매수 기록은 가상의 데이터입니다. 론칭 채널의 실시간 이벤트는 공개 데이터를 조회하는 기능입니다.

같은 서버에 참여한 브라우저는 채널 메시지와 공동 매수 상태를 공유합니다. 초대 링크를 받은 사람은 해당 서버에 참여할 수 있습니다. 이 로컬 데모는 브라우저에 저장된 익명 ID로 멤버십, 모의 거래 기록, 공동 매수 좌석을 구분합니다.

## 단일 공개 채팅방 시안

[trading room](http://127.0.0.1:5173/room.html)은 별도로 빌드한 정적 페이지입니다. 첫 화면 오른쪽 위의 **trading room**으로도 열 수 있습니다. 크롬 확장과 Privy 없이 **Sign in → Create a chat key**에서 로컬 채팅 키를 만들 수 있습니다. 비밀번호를 잊으면 복구할 수 없습니다.

- 데스크톱에서 패널 사이의 손잡이를 드래그하면 채팅 너비와 차트 높이를 조절할 수 있습니다. 손잡이에 포커스를 두고 방향키를 누르면 8px, Shift를 함께 누르면 40px씩 이동합니다. Home과 End는 양 끝으로 이동합니다.
- 메시지 입력창 위의 얼굴 아이콘으로 이모지를, 달러 아이콘으로 종목 티커를 넣습니다. 커서 위치에 삽입하며 텍스트를 선택해 두면 그 부분을 교체합니다.
- 모바일에서는 **Markets**에서 차트와 시세 목록의 분할 비율을 조절하세요. 손잡이를 탭하거나 입력창 위 오른쪽의 레이아웃 아이콘을 누르면 채팅 글자 크기와 패널 크기를 바꿀 수 있습니다. **Backup preview**에서 백업 대기 건수를 확인합니다.
- 크기 설정은 이 브라우저의 로컬 저장소에 데스크톱, 모바일 세로 배치, 모바일 가로 배치별로 저장됩니다. **Reset layout**은 현재 배치만 초기화합니다. 저장소가 차단된 경우 설정은 페이지를 다시 열 때 초기화됩니다.
- 상단 주소를 누르면 전체 주소 확인, 복사, **Back up**, 로그아웃을 할 수 있습니다. **Sign in → Import a key backup**에서 암호화된 Afterbell 키 파일과 비밀번호로 같은 주소를 복원합니다. 파일에는 대화가 없습니다. 채팅 전용 키에 자산을 보내지 마세요.
- [Solana 지갑으로 로그인](docs/chat-core.md#지갑-로그인과-메시지-서명)하려면 **Sign in → Connect 지갑 이름 → Connect and sign**을 선택하세요. 호환 지갑이 감지된 환경에서 표시됩니다. 2분 안에 로그인 요청에 서명하면 30분 동안 로그인 상태가 유지됩니다. 글 작성과 삭제 등은 각각 별도의 서명을 요청합니다. 시드 문구나 지갑 개인키는 입력하지 않습니다.
- **Local · Connect**에서 상대와 새 초대 및 응답 코드를 교환합니다. 서로 주소를 확인하고 둘 다 **Share history**에 서명하면 각자 작성한 과거 기록 전체와 연결을 끊을 때까지의 새 기록을 직접 교환합니다. **Add peer**로 추가한 상대와도 같은 절차를 거칩니다. 다른 사람의 글은 중계하지 않습니다.
- 크레딧과 백업은 모의 값입니다. 997은 본인 카운터의 시작값입니다. 자산 거래와 Walrus 업로드는 실행하지 않습니다. 이전 시안의 서명 없는 기록은 원래 위치에 남겨두며 새 지갑에 귀속하지 않습니다.
- 화면 코드는 `previews/`, 채팅은 `chat-core/`, 공통 저장 모듈은 `shared/`에 있습니다. `npm ci` 후 `npm run build:room`으로 [단일 HTML](frontend/room.html)을 생성합니다. 브라우저로 직접 열어 오프라인 동작을 시험하거나, localhost 또는 HTTPS에서 같은 출처를 유지해 사용하세요. 외부 지갑 연결은 지갑을 지원하는 환경이 필요합니다. `npm run check:ui`는 테스트 전에 시안을 빌드합니다.
- [설계안](docs/one-room.md)에 서명 검증 범위와 운영자 없이 기록을 복구하기 위한 조건을 정리했습니다. 타이포그래피는 로컬 [Roboto](frontend/fonts/OFL.txt)를 사용합니다. 앱과 위젯 배포 키트는 영어만 지원합니다. 사용자 작성 콘텐츠의 미포함 글리프는 시스템 폰트로 표시합니다.


### 사용자 위젯

단일 채팅방의 **Markets → Widgets**를 엽니다. 모바일에서는 하단 **Markets**로 먼저 이동합니다. 위젯이 이미 있으면 **+**를 누릅니다. 목록과 위젯은 차트 아래의 같은 패널을 사용합니다.

- **기본 위젯** · Pulse, Watchlist, Clocks 중 하나를 미리 보고 추가합니다.
- **AI로 만들기** · AI prompt를 복사하고 사용하는 AI에 원하는 구성을 설명합니다. 응답 JSON을 입력란에 붙여넣고 Preview에서 확인합니다.
- **직접 만들기** · Ticker, Stats, Clock, Note로 최대 6개 블록을 조합합니다. Details에서 ID, 버전, 설명을 설정합니다. 블록을 선택해 이동하거나 삭제하고 미리보기에서 Add widget 또는 Save JSON을 선택합니다.
- **가져오기** · 공개 GitHub 저장소 주소, `owner/repo`, JSON 파일 링크를 입력하고 Preview로 내용과 출처를 확인합니다. Open file로 로컬 파일도 설치할 수 있습니다.
- **공유와 관리** · 카드의 •••에서 Save JSON으로 내보낸 `widget.json`을 자신의 공개 저장소 루트에 올립니다. GitHub에서 설치했다면 Copy link를 사용할 수 있습니다. 순서, 너비, 수정과 삭제도 이 메뉴에 있습니다.
- **편집** · 로컬 카드의 Edit는 ID를 유지하며 버전을 올립니다. Edit copy는 로컬 사본에 새 ID를 발급합니다. GitHub에서 받은 카드도 사본으로 편집할 수 있습니다.
- **업데이트** · 카드의 Check update 또는 보드의 원형 화살표로 직접 확인합니다. 출처와 ID가 일치하는 상위 버전의 이름, 설명 및 블록 변경을 검토한 뒤 Update widget으로 승인합니다. 순서와 너비를 유지하며 직전 버전은 Roll back으로 복구할 수 있습니다.
- **저장 범위** · 지갑과 분리된 브라우저 프로필에 12개까지 저장합니다. 설치한 버전과 직전 사본은 오프라인에서도 열립니다. 위젯이 실행하는 외부 코드는 없습니다.

[위젯 작성 가이드](widget-starter/README.md), [공통 형식](widget-starter/widget.schema.json), [바로 설치할 수 있는 예제](widget-starter/widget.json)를 참고하세요. 위젯 검사만 실행하려면 `npm run check:ui -- tests/widget-tools.spec.js tests/widgets.spec.js`를 사용합니다.

### 단일 채팅방의 로컬 저장과 복구

1. 다운로드한 HTML은 같은 경로에서 같은 브라우저 프로필로 엽니다. 웹에서는 HTTPS 또는 localhost에서 `room.html`과 같은 폴더에 [room-sw.js](frontend/room-sw.js)를 둡니다. 처음 온라인으로 접속해 서비스 워커가 정적 HTML을 저장한 뒤에는 서버에 연결하지 못해도 같은 주소로 다시 열 수 있습니다. 서비스 워커는 채팅, 지갑, API 응답을 캐시하지 않습니다.
2. **Sign in**에서 이전에 사용한 주소로 로그인합니다. 로컬 채팅 키는 오프라인에서 비밀번호로 열 수 있습니다. 외부 지갑은 해당 환경에서 메시지에 서명할 수 있어야 합니다. 로그인 전에는 본인 글이 표시되지 않습니다.
3. **Restore verified copy**가 표시되면 검증된 로컬 사본으로 복구를 승인합니다. 원본과 사본이 함께 손상돼 **Recover from backup**이 뜨면 최신 `.abchat` 파일을 선택하고 대화 백업 암호를 입력해 **Verify and restore**를 누릅니다. 자세한 절차는 [복구 안내](docs/chat-core.md#기록에-문제가-있을-때)를 참고하세요.
4. 설치판과 웹 시안은 입력창 위 시계 아이콘의 **Chat backup → Export history**에서 대화만 담는 `.abchat` 또는 암호화된 로컬 키까지 포함한 `.abmove`를 만들 수 있습니다. 웹 시안은 **Backup preview**에서 저장된 글 수와 모의 백업 수를 표시합니다. 오프라인에서도 글 작성과 삭제가 가능합니다. **Markets**에서는 저장된 종목과 기간, 차트, 마지막 체결을 확인합니다. 연결이 돌아오면 시세 요청과 체결 구독이 재개됩니다.

[로컬 저장 모듈](shared/local-store.js)이 HTML에 포함된 sql.js와 브라우저 IndexedDB를 사용합니다. 개인 채팅 저장에 실패하면 입력값을 유지합니다. 이미 공개된 글의 기기 저장에 실패하면 **Offline copy pending**을 표시하고 로컬 저장만 재시도합니다. 앱을 닫기 전에 저장 공간을 확보하고 **Global → Retry save**를 누를 수 있습니다. [SQLite 저장 및 복구 방식](docs/chat-core.md#sqlite-로컬-저장)을 확인하세요. 채팅과 시세는 별도 파일로 관리합니다.

| 항목 | IndexedDB 위치 | 복구 방식 |
| --- | --- | --- |
| 전체 채팅 | `afterbell-global/files/recent.sqlite`, `recent.mirror.sqlite` | 최근 7일의 공개 글 최대 200건을 원본과 사본에 함께 저장하고 읽을 때 두 서명과 ID, 시각을 확인합니다. |
| 차트 라이브러리 | `afterbell-series/files/history.sqlite` | 종목·공급자·기간별로 최근 48개 조회 결과와 한 단계 전 스냅샷을 관리합니다. |
| 지갑별 글, 삭제, 구버전 서명 기록 | `afterbell-room-v2/room/chat:<주소>.sqlite` | 서명, 순번, 이전 해시, 본문 해시와 별도 마지막 해시를 검증하고 작성자별 글을 복원합니다. 모의 잔액과 대기 건수는 브라우저 시안에서 계산합니다. |
| 상대의 기록 | `chat:peer:<내 주소>:<상대 주소>.sqlite` | 상대 주소로 별도 검증하고 재연결 시 마지막으로 저장한 지점부터 요청 |
| 채팅 복구용 사본 | `replica:<기록 키>` | 서명·순서와 마지막 해시 또는 별도 체크포인트를 대조한 뒤 승인받아 복구 |
| 로컬 채팅 키 | `afterbell-room-v2/room/profile` | 비밀번호로 암호화된 키만 저장 |
| 시세 | `afterbell-markets/files/candles.sqlite` | 손상이 감지되면 `candles.previous.sqlite`을 바로 주 파일로 복원하고 두 사본이 모두 손상되면 격리 후 재접속 시 다시 수집 |

시세는 파일 크기, SQLite 무결성, 외래 키, 캔들 가격 범위와 체결 순서를 검사합니다. 마지막 손상 파일은 각각 `candles.quarantine.sqlite`, `candles.previous.quarantine.sqlite`으로 따로 남깁니다. 시세 저장 실패 시 앱을 닫기 전에 저장 공간을 확보하고 차트 상태 메뉴에서 **Refresh**를 선택합니다. 저장을 기다리는 체결은 풀별 최근 512건까지 메모리에 유지합니다.

구버전의 서명된 목록은 해당 주소로 로그인할 때 검증합니다. 새 파일 저장과 구 목록 제거는 하나의 쓰기 작업으로 처리합니다. 검증에 실패하면 원본을 유지하고 로그인을 중단합니다. 두 탭에서 같은 주소로 작성할 때 다른 탭이 먼저 저장했다면 다시 로그인해 최신 기록을 읽어야 합니다.

**로컬 사본을 이용한 복구**는 같은 기기, 브라우저 프로필과 출처에 남아 있는 데이터로 진행합니다. 채팅 본문과 내부 복구 사본은 평문입니다. 키 JSON에는 메시지가 들어 있지 않습니다. 브라우저 데이터를 지우기 전에 `.abmove` 또는 키 JSON과 `.abchat`을 별도 보관하세요. 상대가 받은 사본을 새 기기에 내 기록으로 돌려받는 기능은 아직 없습니다.

**다른 기기로 이전**할 때는 **Export history → Move to a new device**에서 12자 이상의 이전 파일 암호를 설정하고 `.abmove` 파일을 저장합니다. 새 기기의 **Sign in → Move from another device**에서 파일과 이전 파일 암호, 원래 키 암호를 입력합니다. 전체 주소와 글 수를 확인하고 가져오기를 승인하세요. 원래 기기의 키와 대화는 남습니다. 한 기기에서만 작성하세요. 외부 지갑 계정은 같은 지갑으로 로그인해 `.abchat`을 복원하세요. [사용법](docs/desktop.md#새-기기로-옮기기)과 [파일 형식 및 코어 API](docs/chat-core.md#암호화된-백업과-기기-이전)에 자세한 설명이 있습니다.

`npm run check:ui -- tests/sqlite.spec.js tests/storage.spec.js tests/chat.spec.js tests/recovery.spec.js tests/transfer.spec.js tests/markets.spec.js`는 구 기록 이관, 새 기기 이전, 저장 실패, 여러 탭의 동시 쓰기, SQLite 손상과 정적 서버 및 브라우저 종료 후 오프라인 재시작을 검사합니다.

### 단일 채팅방의 실시간 차트

`npm run check:global-live`는 지갑 없이 두 공개 채팅 릴레이의 읽기 응답만 확인합니다. `npm run check:charts-live -- "$APP"`는 사용자 데이터가 없는 임시 프로필에서 BTC/USDT 실시간 봉과 일별 심리 지수를 불러옵니다. 내장 TradingView 위젯과 앱의 권한 분리, 공개 채팅 구독 응답을 검사한 뒤 네트워크를 차단하고 캐시를 확인합니다. 공개 메시지나 주문은 전송하지 않습니다. `npm run check:ui -- tests/series.spec.js tests/global.spec.js`는 별도 공급자 응답과 격리한 릴레이로 전체 흐름을 검사합니다.

`npm run check:rpc-failover -- "$APP"`로 [예비 RPC 자동 전환](docs/validation-0.6.5.md#실시간-시세)을 확인합니다. 첫 소켓 연결을 로컬에서 끊고 새 거래가 예비 소켓으로 들어오는지 확인합니다. 같은 거래에 대해 HTTP 429가 발생했을 때 PublicNode로 다시 요청하는지도 검사합니다.

패키징된 앱은 `npm run check:market-live -- "$APP"`로 [실제 JUP/USDC 체결과 오프라인 복구](docs/validation-0.6.5.md#실시간-시세)를 검사합니다. 새 웹소켓 체결을 기다리고 앱을 완전히 종료한 뒤 같은 프로필에서 거래와 15분봉 96개를 비교합니다.

`npm run check:solana`는 공개 RPC에서 [실제 체결 표본 세 건](tests/solana-mainnet.mjs)을 다시 읽어 이벤트의 매매 방향, 수량과 USDC 거래액을 두 풀 계좌의 잔액 변화와 대조합니다. 온라인 전용 검사이며 로그인과 거래 권한은 필요 없습니다. 외부 RPC에서 과거 거래를 조회할 수 없거나 호출 한도를 초과하면 검사에 실패합니다.

빌드한 `frontend/room.html`을 Chromium에서 직접 열거나 정적 서버에서 `/room.html#markets`로 접속합니다. 모바일은 **Markets**로 이동합니다. 지갑 로그인과 Afterbell API 없이 시세를 볼 수 있습니다. 차트와 SQLite 엔진은 HTML에 포함합니다.

차트 아래 메뉴에서 **Range**는 보고 싶은 기간, **Interval**은 캔들 하나의 길이입니다. 기본값은 1일입니다. 종목을 바꿔도 기간을 유지하고, 다음 접속 시 이 브라우저에 저장한 종목과 기간을 복원합니다. 메뉴에서 좌우 방향키로 열을 옮기고 위아래 방향키로 항목을 골라 Enter로 적용합니다.

| Range | 표시하는 봉 | Interval | 표시하는 기간 |
| --- | --- | --- | --- |
| 1시간 | 1분봉 60개 | 1시간봉 | 7일, 168개 |
| 4시간 | 5분봉 48개 | 4시간봉 | 30일, 180개 |
| 1일 | 15분봉 96개 | 일봉 | 90일, 90개 |
| 1주 | 1시간봉 168개 | 주봉 | 26주, 26개 |

기간에는 현재 진행 중인 봉이 포함됩니다. 차트의 변동률은 선택한 기간의 첫 시가와 마지막 종가로 계산합니다. 필요한 봉이 부족하면 변동률을 비워 둡니다. 시세 상태를 누르면 받은 봉 개수와 간격을 확인할 수 있습니다. 하단 Markets 목록은 항상 24시간 기준입니다.

**Markets → Trades**에서 선택한 풀의 최근 체결을 최대 50건까지 봅니다. 한 트랜잭션에 여러 체결이 있으면 각각 표시합니다. 왼쪽은 기준 토큰의 매수·매도 방향이고 수량 앞의 부호는 해당 토큰의 증감을 뜻합니다. 가격과 총액은 USDC입니다. 행을 누르거나 키보드로 선택해 Enter를 누르면 차트가 체결가와 해당 봉을 가리킵니다. 현재 기간에 봉이 없어도 오른쪽 화살표로 Solana Explorer에서 원거래를 확인할 수 있습니다.

이전 버전에서 저장한 트랜잭션은 마지막 체결만 남아 있어 방향을 ‘—’로 표시합니다. 처음 조회한 풀에 새 체결이 없으면 기존 트랜잭션을 최대 2개 확인합니다. 이 중 3분이 지난 거래는 목록에만 표시하며 시세나 거래량을 바꾸지 않습니다.

- **시장**에서 JUP, BONK, PYTH의 Orca 풀을 하나씩 사용합니다. 가격과 거래량 단위는 USDC입니다. 24시간 변동률은 15분 봉 96개의 첫 시가와 마지막 종가로 계산합니다. 누적 거래량과 변동률은 해당 풀에 한정됩니다.
- **실시간** 체결은 Solana 메인넷의 [logsSubscribe](https://solana.com/docs/rpc/websocket/logssubscribe)로 구독합니다. 설치판은 [기기별 Helius 설정](docs/operations.md)을 따릅니다. 정적 웹은 PublicNode를 사용하고 파일로 열면 Solana 기본 RPC에서 시작합니다. [Orca 프로그램의 Traded 이벤트](https://github.com/orca-so/whirlpools/blob/main/programs/whirlpool/src/events.rs)만 추려 풀 주소, 매매 방향, 토큰 소수 자릿수를 적용합니다. 실패한 트랜잭션과 중복 알림은 제외합니다. 지갑 키나 채팅 정보를 시세 제공자에게 전달하지 않습니다.
- **캔들 생성**은 [Solana 블록 시각](https://solana.com/docs/rpc/http/getblocktime)을 기준으로 합니다. UTC 경계마다 시가, 고가, 저가, 종가, USDC 거래량을 집계합니다. 일봉은 00시, 주봉은 월요일 00시 UTC에 시작합니다. 같은 슬롯은 시각을 한 번만 조회합니다. 늦게 받은 체결은 원래 봉을 고칩니다. 순서는 슬롯과 트랜잭션 내 이벤트 순서를 따르며, 같은 슬롯에서 실행 순서를 알 수 없는 트랜잭션끼리는 수신 순서를 사용합니다. 블록 시각을 모르면 해당 체결을 보류합니다.
- **누락 복구**는 시작과 연결 복귀 시, 체결 알림이 12초 이상 뜸할 때 선택한 풀에서 진행합니다. [최근 서명](https://solana.com/docs/rpc/http/getsignaturesforaddress) 64개 중 최근 3분 이내의 [확인된 트랜잭션](https://solana.com/docs/rpc/http/gettransaction)을 한 번에 최대 6개 조회합니다. 풀별 서명으로 구독과 조회 결과가 겹치는 경우를 걸러냅니다. 탭이 숨겨지거나 오프라인이 되면 구독을 중지합니다.
- **과거 기록**은 [GeckoTerminal](https://api.geckoterminal.com/docs/index.html)에서 가져옵니다. 최근 4시간의 1분 봉으로 1시간과 4시간 차트를, 최근 7일의 15분 봉으로 1일과 1주 차트를 만듭니다. 4시간봉은 4시간 단위의 이력을 요청하고 일봉과 주봉은 일별 이력을 공유합니다. 장기 이력은 선택할 때 불러옵니다. 한 탭에서 과거 기록을 분당 최대 6회 요청하며, 활성 탭에서는 기본 90초 간격으로 다시 동기화합니다. 네트워크나 호출 한도에 따라 갱신이 지연될 수 있습니다.
- **Live**는 WebSocket에서, **Recent**는 RPC 조회에서 최근 90초 이내의 체결을 확인했다는 뜻입니다. **Snapshot**은 조회한 과거 시세, **Cached**는 로컬에 남아 있는 시세입니다. 최근 봉이 없으면 **Delayed**로 표시하고 남아 있는 마지막 봉 시각을 안내합니다. 이력 요청이 실패하면 같은 풀에서 받은 더 짧은 봉을 합쳐 **Partial**로 표시합니다. 시작 시가가 없는 구간은 건너뜁니다. 상태를 누르면 마지막 체결의 UTC 시각, 슬롯, 단가, 수량과 Solana Explorer 링크를 볼 수 있습니다. 받은 기록이 없으면 가격을 비워 둡니다.
- **저장**에는 sql.js를 이용합니다. 기간별 캔들과 풀마다 최근 체결 트랜잭션 최대 512개의 서명, 시각, 슬롯, 체결별 수량·거래액·매매 방향을 담은 SQLite 파일을 같은 브라우저의 IndexedDB `afterbell-markets/files/candles.sqlite`에 보관합니다. 기기나 출처가 달라지면 별도 캐시를 사용합니다. 저장을 차단하면 탭 메모리에서만 동작합니다. 채팅용 DB는 분리되어 있습니다.
- **제약**이 있습니다. 연결이 오래 끊기거나 거래가 몰리면 일부 체결을 놓칠 수 있습니다. 최근 봉의 거래량은 잠정치이며 동기화 때 과거 봉이 수정될 수 있습니다. 거래 판단용 확정 데이터, 모든 DEX를 합친 시세, 펌펀 신규 민트 자동 등록, 실제 주문은 포함하지 않습니다.
- 차트는 [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/)를 사용합니다. HTML의 출처 링크와 `licenses` 템플릿에 고지와 라이선스가 들어 있습니다. `npm run check:ui -- tests/markets.spec.js`는 외부 API를 모의 처리해 체결 파싱, 재연결, 캔들 집계, SQLite 복구, 작은 화면에서의 조작을 검사합니다.

