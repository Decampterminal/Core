# decamp 설치와 업데이트 검증

Apple silicon Mac, Intel Mac, Windows x64에서 각각 실행합니다. 이 절차는 [현재 후보](../desktop/releases.json)를 새로 설치한 뒤 [검사 기준 버전](../desktop/upgrade-from.json)에서 업데이트하는 과정을 별도로 검사합니다. 두 버전의 파일을 다시 빌드하지 않습니다.

## 준비

1. 기존 decamp 설치가 없는 전용 테스트 계정에서 데스크톱에 로그인합니다. 로컬 프로필과 키는 임시 폴더에서 생성되고 검사 종료 시 정리됩니다. 일상적으로 쓰는 계정에서는 실행하지 마세요.
2. 기기에 맞는 Node.js 24를 사용합니다. Apple silicon에서는 ARM64 버전을 사용합니다. Mac에는 `codesign`과 `lipo` 등 개발자 명령줄 도구가 필요합니다. Windows에서는 Windows PowerShell과 GUI 세션이 필요합니다.
3. 한 폴더에 해당 기기용 파일 두 개를 원래 이름으로 넣습니다.

| 기기 | 이전 버전 | 검증 대상 |
| --- | --- | --- |
| Apple silicon Mac | `decapm-0.6.5-macOS-arm64.zip` | `decapm-0.6.10-macOS-arm64.zip` |
| Intel Mac | `decapm-0.6.5-macOS-x64.zip` | `decapm-0.6.10-macOS-x64.zip` |
| Windows x64 | `decapm-0.6.5-Windows-x64-Setup.exe` | `decapm-0.6.10-Windows-x64-Setup.exe` |

소스 루트에서 실행하는 경우 `npm ci --ignore-scripts`로 의존성을 준비합니다. 오프라인 기기 검증 키트에는 테스트용 JavaScript 의존성이 포함되어 있어 이 단계를 생략할 수 있습니다.

```sh
node desktop/check-device.mjs "/path/to/downloads"
```

PowerShell에서는 `node desktop/check-device.mjs "C:\decapm QA"`처럼 지정합니다. `npm run check:device -- "경로"`도 같습니다. 인수가 없으면 `AFTERBELL_RELEASE_DIR`을 읽고, 변수도 없으면 `desktop/dist`에서 찾습니다.

두 버전의 파일 크기와 SHA-256을 `desktop/upgrade-from.json` 및 `desktop/releases.json`과 비교합니다. 서명된 파일로 전환할 때는 승인한 파일의 버전표를 먼저 검토하세요. 현재 후보는 Mac 임시 서명, Windows 미서명 상태입니다. 운영체제의 실행 차단이나 경고가 발생하면 보호 기능을 변경하지 말고 차단 사실과 기기 정보를 남기세요.

별도로 설치한 후보 앱에서 시스템 암호화를 확인할 때는 `npm run check:connection -- --require-encrypted "$APP"`를 실행합니다. `$APP`은 Mac의 `decapm.app/Contents/MacOS/decapm`, Windows의 설치된 `decapm.exe` 경로입니다. 임시 프로필에서 임의의 테스트 키를 만들고 격리된 RPC 응답으로 검증합니다. `--live`를 추가하면 실제 공개 HTTPS·WSS 주소로 연결하여 위젯에서 공급자를 바꾼 뒤 새 체결을 기다립니다. 개인 키 입력은 필요하지 않습니다.

## 검사 순서

- 0.6.10을 새로 설치합니다. 실행 중인 프로그램의 버전, CPU, 실제 경로와 격리 프로필을 확인하고 로그인 후 메시지 0건을 확인합니다. 앱을 종료하고 제거합니다.
- 0.6.5를 설치합니다. 새 채팅 키로 글 두 건을 서명하고 한 건을 삭제합니다. Market pulse 위젯을 설치하고 전체 폭으로 바꿉니다. 앱을 완전히 종료합니다.
- 동일한 위치에 0.6.10을 설치합니다. 같은 프로필에서 키를 잠금 해제하고, 새 글을 쓰기 전 SQLite의 SHA-256이 이전과 같은지 검사합니다. 대화 서명, 삭제 이력과 위젯 너비를 확인합니다. 기존 위젯에 마우스를 올리고 설정을 열어 Solana public으로 변경합니다.
- 0.6.5에서 저장한 분할 트리가 0.6.10에서도 같은지 확인합니다. 같은 창 크기에서 채팅 폭과 차트 높이의 비율 차이가 각각 0.002 미만이어야 합니다.
- 새 글을 쓰고 앞선 기록과 해시 연결을 확인합니다. 재실행 후 이전 글과 새 글의 서명, 남은 메시지 두 건, 삭제 한 건, 위젯과 시세 연결 설정을 확인하고 앱을 제거합니다.

Mac은 `~/Applications/decapm.app`에 설치합니다. 기존 앱이 있으면 중단하고, 새 앱의 코드 서명과 번들 ID 및 버전을 검사한 뒤 테스트에서 설치한 앱만 교체합니다. Windows는 실제 NSIS의 무인 설치와 제거를 사용합니다. 설치 위치, 현재 사용자 레지스트리의 버전과 제거 명령, 시작 메뉴 및 바탕 화면 바로가기의 대상을 확인합니다. 기존 설치나 바로가기를 발견하면 중단합니다.

## 결과 판정

실행마다 `desktop/dist/device-results/` 아래 새 폴더에 `result.json`과 최대 네 장의 화면을 저장합니다. 성공 시 `status`는 `passed`이고 프로세스 종료 코드는 0입니다. `blocked`는 실행 조건 미충족, `failed`는 실행 중 실패입니다. 증거로 파일 해시, 운영체제와 기종, 버전, 단계, SQLite 해시, 실행 시각 및 스크린샷을 보관합니다. 실제 기종과 결과 기록이 일치하는지 확인하세요. 계정 데이터와 개인키 파일은 결과에 포함하지 않습니다.

검사는 Electron에서 설치된 실행 파일을 직접 실행합니다. OS 경고창, 다운로드 출처에 따른 신뢰 판정, 바로가기 직접 클릭, 자동 업데이트 기능은 별도 점검 대상입니다. 이 제품의 업데이트 방식은 새 버전을 내려받아 교체 설치하는 방식입니다.

## 전용 러너

저장소 루트로 사용하는 경우 `.github/workflows/desktop-devices.yml`을 기본 브랜치에서 수동 실행할 수 있습니다. 전용 실제 장비의 로그인 세션에서 러너를 실행하고 `AFTERBELL_RELEASE_DIR`을 체크아웃 폴더 밖의 설치 파일 경로로 지정합니다. 각 러너에는 `self-hosted`, `afterbell-device`와 OS 및 아키텍처 라벨을 지정합니다. Mac은 `macOS`와 `ARM64` 또는 `X64`, Windows는 `Windows`와 `X64`입니다. 서명 장비와 분리하고 `desktop-devices` 환경을 신뢰할 수 있는 브랜치로 제한합니다. 세 작업의 결과는 각 기기별 아티팩트로 저장됩니다.
