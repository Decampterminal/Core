# Afterbell 운영 RPC와 도메인

0.6.6의 운영 RPC 공급자는 **Helius**, 대표 주소는 **`https://afterbell.market`** 으로 지정했습니다. 기준 설정은 [desktop/network.json](../desktop/network.json)입니다. 2026-12-13 UTC 기준으로 운영 키와 도메인 소유권이 확인되지 않아 공개 전환을 보류한 상태입니다. 이 저장소에서 도메인 구매, 유료 플랜 가입, DNS 변경이나 외부 배포를 실행하지 않습니다.

## 시세 연결

| 항목 | 운영 설정 |
| --- | --- |
| 체인 | Solana `mainnet-beta` |
| 체결 구독 | `wss://mainnet.helius-rpc.com/`, 세 거래 풀에 각각 `logsSubscribe`, `confirmed` |
| 누락 구간 확인 | `https://mainnet.helius-rpc.com/`, `getSignaturesForAddress`, `getTransaction`, `getBlockTime` |
| 예비 경로 | PublicNode의 `solana-rpc.publicnode.com`에서 HTTPS와 WSS 사용. WSS 구독 실패 시 `api.mainnet-beta.solana.com`도 시도 |
| 과거 캔들 | GeckoTerminal과 기기 내 SQLite 캐시 |

### 앱에서 바꾸기

Solana 차트·시세 목록·체결·가격 위젯이 하나의 연결을 공유합니다. 타 거래소 차트와 [공개 채팅 릴레이](chat-core.md#전체-채팅)는 이 RPC의 URL이나 키를 사용하지 않습니다. [RPC settings](desktop.md#rpc와-api-키)에서 공급자를 선택합니다. 저장한 사용자 설정이 실행 환경보다 우선하며, **Automatic**으로 돌아가면 환경 변수로 지정한 연결을 사용합니다. **Reset**은 사용자 설정만 삭제합니다. 과거 봉과 위젯 정의, 채팅 기록은 유지됩니다.

- **Test**는 해당 주소로 Solana 메인넷 식별값과 JUP 풀의 거래 목록을 확인하고, 세 거래 풀의 서로 다른 구독 응답을 기다립니다. 공개 PublicNode 프리셋만 Solana 공개 소켓을 대신 검사하고 결과에 표시할 수 있습니다. 사용자 지정 주소 검증은 예비 연결로 통과할 수 없습니다.
- **Save**는 Helius 또는 직접 지정한 연결의 검사를 반복합니다. 실패하거나 창을 닫아 취소하면 기존 공급자가 유지됩니다. 성공하면 이전 HTTP 요청과 소켓을 중단하고 현재 종목의 누락 구간을 조회합니다. 공개 프리셋과 기본값은 오프라인에서도 선택할 수 있습니다.
- [메인 프로세스의 설정 저장소](../desktop/connection-store.cjs)가 [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)의 비동기 API로 키와 직접 입력한 URL 전체를 암호화하여 앱 프로필의 `market-connection.json`에 저장합니다. 공개 프리셋은 식별자만 저장합니다. Linux에서 기본 텍스트 저장소를 감지하거나 암호화를 사용할 수 없으면 **Use once**로 프로세스 메모리에만 적용합니다. 종료 후 기존의 공개 설정으로 돌아갑니다.
- 기존 설정 파일을 읽을 수 없으면 기본 연결을 사용합니다. 잠금 해제나 초기화 전에는 파일을 교체하지 않습니다. 앱은 저장된 원문을 화면에 돌려주지 않습니다. 사용자가 새로 입력한 값만 눈 아이콘으로 볼 수 있습니다. 직접 입력한 호스트는 인증 정보가 포함될 수 있어 **Custom RPC**로 표시합니다. 설정 파일과 로그를 공유하지 마세요.
- 시세 위젯은 정해진 가격·통계만 받습니다. 키, 인증 주소와 임의 네트워크 요청은 위젯 스키마에 포함되지 않습니다. 공유 템플릿, 설명이나 메모 본문에 사람이 직접 입력한 내용은 JSON에 들어가므로 인증 정보를 붙여 넣지 마세요.

### 자동 연결과 운영 환경

[Helius의 RPC](https://www.helius.dev/docs/getting-data/quickstart)와 [구독 방식](https://www.helius.dev/docs/api-reference/rpc/websocket/logssubscribe)을 사용해 데스크톱에서 직접 연결합니다. 앱 자체 중계 서버는 필요하지 않습니다. 운영 키는 **기기별로 실행할 때** `AFTERBELL_HELIUS_API_KEY` 환경 변수에 전달합니다. 배포 파일에 공용 키를 넣으면 설치한 사람이 추출할 수 있습니다. 모든 사용자에게 운영자가 비용을 부담하는 연결이 필요하다면 별도 인증과 비용 통제 방식부터 정해야 합니다.

1. Helius에서 이 프로젝트에 사용할 키를 발급한 뒤 [요청 한도](https://www.helius.dev/docs/billing/rate-limits)와 사용량을 확인합니다. 기기당 소켓 하나와 구독 세 건을 유지하며, 이력 복구 시 추가 HTTP 요청이 발생합니다.
2. OS 비밀 저장소나 비밀 관리 도구를 통해 실행 환경에 키 **값만** 주입합니다. 명령줄 인수, 셸 이력, Git, 정적 파일, 공유 로그에는 키나 인증 URL을 넣지 않습니다. `.env` 파일을 자동으로 읽지 않습니다.
3. 기존 `AFTERBELL_SOLANA_WS` 설정을 해제하고 실행 중인 앱을 완전히 종료합니다. 키를 주입한 환경에서 Mac은 `/Applications/Afterbell.app/Contents/MacOS/Afterbell`, Windows는 설치된 `Afterbell.exe`를 실행합니다. 별도 환경에서 시작한 앱은 해당 키를 상속하지 않을 수 있습니다. 키 교체 시에도 재시작합니다.
4. 시세 상세에서 연결 호스트를 확인합니다. `Live`는 소켓으로 받은 체결, `Recent`는 RPC 조회 결과, `Cached`는 기기의 이전 기록을 뜻합니다. `Live`만으로 Helius 사용 여부를 판정할 수 없습니다.

앱 메인 프로세스가 키를 읽고 HTTP와 WSS 인증 URL을 구성합니다. 화면에는 호스트와 필요한 시세 데이터만 전달합니다. 시세 연결은 지갑 키, 대화, 주문을 전송하지 않습니다. RPC 사업자는 연결 기기의 IP와 요청한 공개 풀·거래 정보를 볼 수 있습니다. 로컬 프로세스를 제어할 수 있는 사람에게서 실행 중인 키를 숨길 수는 없습니다.

**Automatic**에서 환경 변수 키가 없거나 형식에 맞지 않으면 PublicNode부터 사용합니다. HTTP 요청 실패 시 해당 호스트를 30초 동안 건너뜁니다. WSS 구독이 12초 안에 완료되지 않거나 연결이 끊기면 다음 소켓을 시도합니다. 정상적으로 연결된 예비 소켓은 재접속할 때까지 유지될 수 있습니다. **Automatic**에서 `AFTERBELL_SOLANA_WS`를 지정하면 첫 WSS 주소에만 우선 적용되며 Helius 키는 추가하지 않습니다. 브라우저 시안 역시 운영 키를 읽지 않습니다. [Solana 공용 엔드포인트](https://solana.com/developers/docs/references/clusters)는 응답 제한이 있으므로 예비 연결 결과로 운영 검사를 통과시킬 수 없습니다.

## 사이트 연결

대표 주소는 `www` 없는 루트입니다. 랜딩은 `/`, 문서는 `/docs.html`, 다운로드는 `/download.html`, 위젯은 `/widgets.html`과 `/widget-guide.html`에 둡니다. 앱의 로컬 주소 `afterbell://room`과 데이터 저장 위치는 그대로 유지합니다. 도메인이 없어도 설치된 앱과 P2P 채팅은 동작합니다.

1. [IANA가 안내하는 .market 등록기관](https://www.iana.org/domains/root/db/market.html)의 [RDAP 조회](https://rdap.identitydigital.services/rdap/domain/afterbell.market)와 등록 대행사에서 소유권과 등록 조건을 다시 확인합니다. 조회 결과가 404이거나 DNS가 NXDOMAIN이어도 등록 가능 여부와 가격은 별도로 확인해야 합니다.
2. 도메인 소유권을 확보한 뒤 정적 호스팅에 `afterbell.market`을 연결합니다. 해당 호스트가 발급한 A·AAAA 또는 루트 별칭 값만 DNS에 적용하고 TLS 인증서 발급을 확인합니다. `www`를 제공한다면 경로를 보존해 대표 주소로 리디렉션합니다.
3. [서명과 공증](signing.md), [기기 검증](device-checks.md) 후 승인한 세 파일을 `desktop/dist/`에 둡니다. [출시 절차](release.md)에 따라 새 파일의 해시를 확정합니다. 프로젝트 루트에서 Node.js 24와 Python 3으로 아래 명령을 실행합니다.

```sh
npm ci
npm run check:operations
npm run build:production-site
npm run check:staging
```

4. `landing/dist/`의 내용만 사이트 루트에 배포합니다. 단일 파일 150 MB 이상을 지원해야 합니다. [정적 사이트 안내](../landing/README.md)의 보안 헤더와 후보 빌드 색인 제외 설정을 확인합니다. `npm run build:landing` 또는 `npm run check:ui`를 따로 실행하면 개발용 출력으로 교체됩니다. 전체 검사 `npm test`는 배포용 출력을 유지합니다.
5. 키를 주입한 환경에서 `npm run check:production`을 실행합니다. 두 대상이 모두 `PASS`인지 확인한 뒤 실제로 내려받은 세 파일의 SHA-256을 승인한 해시와 대조합니다. 운영 검사는 도메인 등록, 인증서 발급, 설치 파일 업로드를 수행하지 않습니다.

## 검사 결과 읽기

| 명령 | 확인할 내용 |
| --- | --- |
| `npm run check:operations` | 네트워크 없이 인증 경로, 요청 범위, 장애 시 전환, 체인 및 사이트 판정 규칙 검사 |
| `npm run check:public-rpc` | 운영 키 없이 공용 메인넷의 슬롯·거래·블록 시각 및 구독 3건 검사. `DEGRADED`는 예비 소켓으로 전환한 상태 |
| `npm run check:connection -- --require-encrypted "$APP"` | 임시 프로필의 모의 RPC, 키 교체·초기화와 운영체제 암호화 확인. `--live`를 함께 쓰면 공개 HTTPS·WSS로 직접 변경하고 새 체결을 확인 |
| `npm run check:rpc-failover -- "$APP"` | [설치판 예비 RPC 전환 검사](validation-0.6.5.md#실시간-시세). 로컬 소켓 연결 중단과 HTTP 429를 재현하고 실제 공용 메인넷 체결과 대조 |
| `npm run check:production` | Helius 직접 인증, 메인넷 제네시스 해시, 실제 거래와 블록 시각, 서로 다른 구독 3건, 사이트 DNS·HTTPS·대표 주소와 배포 목록의 버전·파일명·크기·해시 대조 |

운영 검사에서 하나라도 실패하면 종료 코드는 1입니다. 이 검사는 배포 목록의 일치 여부를 검사하며 설치 파일 본문은 내려받지 않습니다. Helius 검사에 예비 공급자나 사용자 지정 소켓을 쓰지 않습니다. 키가 없으면 Helius 요청을 보내지 않고 도메인 검사를 계속합니다.
