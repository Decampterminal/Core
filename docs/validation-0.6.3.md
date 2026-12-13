# Afterbell 0.6.3 출시 후보 검증

2026-12-13 UTC에 Linux x64에서 빌드한 후보입니다. 랜딩 페이지, 위젯의 RPC 설정, 설치 파일과 실시간 시세를 확인했습니다. 공개 도메인 전환과 외부 배포는 진행하지 않았습니다.

## 위젯 설정

차트, 시세 목록, 체결 내역, 기존 시세 위젯에 마우스를 올리거나 키보드로 이동하면 설정 버튼이 나타납니다. 터치 화면에서도 버튼을 바로 누를 수 있습니다. **RPC settings**는 같은 프로필의 시세 위젯에 연결 하나를 적용합니다. 시계와 메모는 위젯 자체 설정을 엽니다.

- 데스크톱 앱에서 **Automatic**, **PublicNode**, **Solana public**, **Helius**, **Custom RPC**를 선택합니다. 사용자 지정 주소는 HTTPS를 사용합니다. WSS를 생략하면 HTTPS 주소에서 유도합니다. 키를 따로 입력할 경우 경로나 쿼리의 `{key}` 자리에 대입합니다.
- **Test**는 현재 연결을 유지합니다. **Save**는 사용자 지정 주소와 Helius의 메인넷, JUP 거래 조회, 세 구독 응답을 확인한 뒤 연결을 전환합니다. 실패하거나 검사를 취소하면 이전 연결을 유지합니다. **Reset**은 사용자 설정을 삭제합니다.
- 앱을 종료한 뒤에도 사용하려면 운영체제의 암호화 저장소가 필요합니다. 격리된 GNOME 키링에서 주소와 시험용 키가 암호화되고 재시작 후 복원되는지 확인했습니다. 암호화를 사용할 수 없는 별도 프로필에서는 **Use once**로만 적용되고 재시작 후 해제됐습니다. 위젯 JSON과 채팅 내보내기에 키를 포함하지 않습니다.
- 웹 버전은 공개 연결만 선택할 수 있습니다. 랜딩의 체험 화면은 예시 데이터를 사용하며 키를 입력받지 않습니다. [연결과 보관 방식](operations.md#앱에서-바꾸기)을 참고하세요.

## 자동 검사

`npm run check:candidate`는 설치 파일 검사기의 Python 테스트 9개, `npm run check:all`의 203개 테스트, 실제 설치 파일 3개 검사를 순서대로 실행합니다. 203개 중 Node.js 검사는 91개, Chromium 검사는 112개입니다. 인수 검사 46개는 Chromium 수치에 포함됩니다.

| 검사 | 통과 |
| --- | ---: |
| 데스크톱 | 39 / 39 |
| 운영 설정 | 17 / 17 |
| 정적 사이트와 배포 준비 | 3 / 3 |
| Solana | 3 / 3 |
| 채팅과 묶음 처리 | 23 / 23 |
| 프로토콜 | 6 / 6 |
| 브라우저 | 112 / 112 |

공용 RPC 점검에서 결과를 출력한 뒤 소켓 종료를 기다리며 프로세스가 1분 이상 남는 현상을 확인했습니다. 명령행 검사기는 모든 검사와 결과 출력을 마치면 종료하도록 수정했습니다. 상대가 소켓을 닫지 않는 조건을 재현해 예비 연결 성공 시 종료 코드 0, 전체 연결 실패 시 1을 확인했습니다. 실제 공용 RPC 재검사는 14초에 끝났습니다.

실제 앱을 사용하는 아래 검사는 위 테스트 합계와 별도로 수행했습니다.

- **업데이트** — 임시 프로필에서 0.6.2와 0.6.3의 패키지 코드를 순차 실행했습니다. 이전 서명 메시지, 삭제 기록, SQLite 해시와 넓게 설정한 Market pulse 위젯을 유지했습니다. 기존 위젯에서 Solana public을 선택하고 새 메시지를 쓴 뒤 재실행해 두 변경을 확인했습니다.
- **채팅** — 세 프로필에서 연결 동의, 직접 동기화, 서명과 삭제 검증, 다른 피어로 전달하지 않는 동작, 개별 연결 해제를 확인했습니다. 암호화된 대화와 서명 키를 새 프로필로 이전하고 손상된 SQLite 한 파일 및 두 파일의 복구를 검사했습니다. GitHub 위젯의 설치와 업데이트는 모의 응답을 사용했고 오프라인 되돌리기를 확인했습니다.
- **실행 범위** — 공통 앱 코드를 Linux Electron에서 실행했습니다. 기기에서 설치 프로그램을 실행하는 검사는 아래 공개 전 조건으로 남아 있습니다.

## 랜딩 페이지

`npm run bundle:site`로 홈, 위젯, Docs, 위젯 가이드, 다운로드와 설치 파일을 묶습니다. [배포 폴더](../landing/README.md)에는 설치 파일을 포함한 35개 파일이 있습니다. `--assets-only` 옵션으로 묶은 ZIP은 32개 파일이므로 아래 설치 파일 세 개를 사이트 루트에 함께 둡니다.

- `_headers`를 적용한 로컬 HTTP에서 다섯 페이지를 320, 390, 1440px로 검사했습니다. 가로 넘침과 같은 줄 버튼의 상단 차이는 0px, 주요 버튼의 최소 높이는 44px였습니다. 이미지와 내부 링크 53곳, 로컬 Roboto, 페이지 제목과 기준 URL을 확인했습니다.
- 전달한 단일 HTML을 오프라인에서 열고 320, 390, 680, 768, 980, 1440px로 다섯 페이지를 확인했습니다. 화면 30개에서 측정한 버튼 그룹 191개의 상단 위치와 높이 차이가 모두 0px였고 외부 요청은 없었습니다.
- 소스 ZIP을 별도 폴더에서 다시 빌드했습니다. 채팅 코드, 앱과 웹 화면, 미리보기 HTML, 배포 폴더 35개 파일의 내용이 전달본과 일치했습니다. 이때 설치 파일은 이미 검증한 같은 후보를 사용했습니다.
- 다운로드 화면의 **Check file**로 네트워크를 끈 상태에서 실제 설치 파일 세 개를 각각 대조했습니다. 브라우저가 파일을 전송한 요청은 0건입니다. 같은 크기로 바이트를 바꾼 파일과 크기가 달라진 파일은 거부됐습니다.
- 로컬 HTTP로 세 파일을 다시 내려받아 응답 코드 200, 파일 크기, SHA-256을 확인했습니다. 전체 사이트 ZIP과 버전표도 일치했습니다. 전체 ZIP은 396,195,660바이트이며 SHA-256은 `d8255ece77763dab16975d403126bda323142b7f221884d8a8d7510b4378a55c`입니다.

## 실시간 시세

실제 Solana 메인넷에서 확인한 JUP/USDC 풀은 `4Ui9QdDNuUaAGqCPcDSp191QrixLzQiLxJ1Gnqvz3szP`입니다.

| 실행 | 확인한 결과 |
| --- | --- |
| `check:connection`의 실제 연결 검사 | 기존 Market pulse에서 PublicNode HTTPS와 Solana 공개 WSS를 Custom RPC로 적용했습니다. [새 체결](https://explorer.solana.com/tx/4bXANuDqCcEDVYfSm4XLhEmW122UaAEXm2XNG5PCp5WFu8vZxWwK86iFaHYQH2Wfrcr5aksXjKfzY4cQ1GkWdJ85)을 받고 재시작 시 설정 복원과 초기화를 확인했습니다. |
| `check:market-live` | [슬롯 480879276](https://explorer.solana.com/tx/3CXFt5fo7hyRcPg1dNjZ3aTEvEUeD6XKSbB59yAPPmFtjfXjhQxTTi8dfR1MY4TaorjgM8RZo3kdspku6VzB735d)의 매수량 2.432076 JUP, 거래액 0.489281 USDC를 메인넷 거래 내역과 대조했습니다. |
| `check:rpc-failover` | 첫 소켓의 TLS 연결을 로컬에서 끊은 뒤 `api.mainnet-beta.solana.com`에서 [슬롯 480878685](https://explorer.solana.com/tx/5TZrHEYWnrx9dEGSQVNZEctsrWeCh1DZXpVM7HzFnZwD7rjJP2nxKhKSjzJzJM81nMmGU5vYbZ2ETmgkrkgh2xXt)의 새 매도를 받았습니다. 별도로 첫 HTTP 요청에 429를 모의 반환하고 PublicNode에서 같은 거래와 블록 시각을 실제로 조회했습니다. |

예비 연결의 첫 검사 프로세스는 체결 대기 중 종료되어 결과에 포함하지 않았습니다. 재실행에서 기록한 73.405초는 새 체결이 관측되기까지의 시간으로 거래가 발생할 때까지의 대기를 포함합니다.

두 시세 검사에서 프로세스를 종료하고 네트워크를 차단한 뒤 다시 실행했습니다. 모두 마지막 체결과 15분 봉 96개를 복원했고 온라인과 오프라인의 SQLite SHA-256이 일치했습니다.

| 실행 | SQLite SHA-256 |
| --- | --- |
| 실시간 체결 | `e286e79af49f1337895256bba83b28e2512620c33117c948d6609998ae519fe3` |
| 예비 RPC | `74a41b9cca545d76c6e226673ecb2018246b32022bbbe5256c2ea8667e66a559` |

## 설치 파일

[보관된 버전표](../landing/releases.json)와 세 파일의 바이트 수와 SHA-256을 확인했습니다. 공통 `app.asar`의 SHA-256은 `0100a3143e0daee5fa4a60a23353296832197e76ded62aa52a8dfbcc992e9c7d`이며 Linux에서 검사한 사본과 일치합니다.

| 대상 | 바이트 | SHA-256 |
| --- | ---: | --- |
| Apple silicon | 121,184,299 | `5daa6327276b8d2bf60335a0d9470644491ac259c9fe2cdbf2f5832acd34268c` |
| Intel Mac | 127,151,997 | `40d7126f04e6d4616166c7bdae23c68bbb52c07d5f5f9c8979eab43bed875d6c` |
| Windows x64 | 146,737,798 | `d37b14882e9b0d27201d5d4fbd60ef66552e315de84c6698265c2f664c30f229` |

macOS ZIP의 CRC, 각 앱의 리소스 해시 238개와 Mach-O 파일 14개씩을 검사했습니다. Apple silicon의 코드 페이지 55,684개와 Intel의 57,135개가 일치했습니다. Windows 파일은 7-Zip 검사와 설치·제거 프로그램의 PE 형식, 앱의 x64 아키텍처를 확인했습니다.

Mac에서 자신의 CPU에 해당하는 명령을 실행합니다.

```sh
shasum -a 256 Afterbell-0.6.3-macOS-arm64.zip
shasum -a 256 Afterbell-0.6.3-macOS-x64.zip
```

Windows PowerShell에서 다음 명령을 실행합니다.

```powershell
(Get-FileHash -Algorithm SHA256 -LiteralPath .\Afterbell-0.6.3-Windows-x64-Setup.exe).Hash
```

해시가 다르면 설치를 중단합니다. 현재 값은 서명 전 후보에만 적용됩니다. [정식 서명과 공증](signing.md)을 마친 파일은 새로 검증하고 버전표와 사이트를 다시 만들어야 합니다.

## 공개 전 조건

- **운영 연결** — `npm run check:production`은 `AFTERBELL_HELIUS_API_KEY` 미설정과 `afterbell.market`의 DNS 조회 실패로 종료됐습니다. `check:public-rpc`에서 PublicNode HTTPS가 응답했으나 WSS 구독에 실패했고 Solana 공개 WSS가 3개 구독에 응답했습니다. 공용 연결 상태는 `DEGRADED`입니다.
- **게시자 확인** — 현재 Mac 파일은 임시 서명 상태이고 Windows 설치 파일은 게시자 서명이 없습니다. Apple Developer ID, 공증과 Windows 게시자 서명 검증이 남아 있습니다.
- **기기 검사** — Linux에서 `check:device`를 실행하면 대상 기기 조건으로 중단됩니다. 실제 Apple silicon, Intel Mac, Windows x64의 [설치 및 업데이트](device-checks.md) 확인이 남아 있습니다.
- **운영 사이트** — 공개 전 [운영 절차](operations.md)에 따라 키와 DNS, 인증서, 다운로드를 확인합니다. 현재 후보는 검색 색인이 차단된 상태입니다.

