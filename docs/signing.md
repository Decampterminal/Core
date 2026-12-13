# Afterbell 설치판 서명과 공증

현재 0.6.6 다운로드는 테스트용입니다. Mac 앱은 임시 서명 상태이고 Windows 게시자 서명은 없습니다. 아래 절차로 새로 만든 설치 파일의 해시와 네이티브 검증 결과가 모두 확인된 뒤 다운로드를 교체합니다.

`npm run build:desktop`은 테스트용 파일을 만듭니다. `npm run sign:desktop`은 대상 하나를 받아 별도 임시 폴더에서 빌드합니다. 검증을 통과한 ZIP 또는 EXE와 최종 SHA-256 파일만 `desktop/dist/signed/`에 남깁니다. `DESKTOP_OUT`을 지정하면 그 아래 `signed/`를 사용합니다. 실패 시 이전에 성공한 파일이 남을 수 있으므로 릴리스마다 새 출력 경로를 사용하세요. 원본 후보와 사이트는 유지됩니다.

## 공통 준비

검토한 동일한 소스에서 Node.js 24로 실행합니다. 인증서 파일과 개인키는 프로젝트 폴더에 두지 않습니다. 앱에는 서명용 계정이나 인증 정보를 넣지 않습니다.

```sh
npm ci
npm ci --prefix desktop
npm run check:desktop
```

## Mac 두 종류

Xcode의 명령줄 도구를 사용할 수 있는 macOS에서 실행합니다. 서명 계정의 키체인에는 팀에 해당하는 유효한 [Developer ID Application 인증서](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)와 개인키가 있어야 합니다. `security find-identity -v -p codesigning` 결과에 해당 팀의 유효한 서명 ID가 하나여야 합니다. 여러 개가 보이면 전용 서명 계정에서 사용할 키체인을 정리합니다.

[Apple 공증 절차](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow/)에 따라 같은 계정에서 `xcrun notarytool store-credentials "afterbell-release"`를 한 번 실행하고 안내에 따라 키체인에 프로필을 만듭니다. 이미 만든 프로필을 사용할 수도 있습니다. 비밀번호는 명령이나 워크플로에 적지 않습니다.

```sh
export APPLE_TEAM_ID='<10자리 Apple 팀 ID>'
export APPLE_NOTARY_PROFILE='afterbell-release'
npm run sign:desktop -- darwin-arm64
npm run sign:desktop -- darwin-x64
```

1. [Electron 서명 도구](https://www.electronjs.org/docs/latest/tutorial/code-signing)가 중첩 코드부터 앱까지 서명합니다. Hardened Runtime과 보안 타임스탬프를 적용하며 앱 권한은 JIT 실행만 허용합니다. 아키텍처, 앱 ID, 서명자, 팀 및 중첩 서명을 검사합니다.
2. 공증용 ZIP을 Apple에 전송합니다. `notarytool`에서 최대 40분 동안 응답을 기다립니다. 유효한 제출 ID와 `Accepted`를 모두 확인해야 계속합니다.
3. 승인된 앱에 티켓을 붙인 뒤 배포 ZIP을 다시 만듭니다. 추출한 앱에서 `codesign --verify --deep --strict`, `xcrun stapler validate`, `spctl --assess --type execute`를 실행합니다. 로그에 표시된 두 제출 ID를 보관합니다.

거절되면 `xcrun notarytool log <제출-ID> --keychain-profile "$APPLE_NOTARY_PROFILE"`로 원인을 확인합니다. 처리 지연 시 `notarytool history`와 `notarytool info`에서 이전 제출 상태를 먼저 확인합니다. 인터넷 연결이 필요합니다.

## Windows x64

Windows SDK, NSIS 3과 7-Zip을 설치합니다. `makensis.exe`는 PATH에 있어야 합니다. 필요하면 `WINDOWS_SIGNTOOL`과 `SEVENZIP`에 도구의 절대 경로를 설정합니다. 서명 장치나 서비스의 키 공급자가 Windows 인증서 저장소를 통해 개인키 연산을 지원해야 합니다. 서명 계정에서 `Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert`로 유효한 게시자 인증서의 지문을 확인합니다.

```powershell
$env:WINDOWS_CERT_THUMBPRINT = '<공백 없는 40자리 인증서 지문>'
$env:WINDOWS_TIMESTAMP_URL = '<발급사가 안내한 RFC 3161 타임스탬프 URL>'
npm run sign:desktop -- win32-x64
```

[SignTool](https://learn.microsoft.com/en-us/dotnet/framework/tools/signtool-exe)의 `/sha1`은 인증서 선택에 쓰입니다. 파일과 타임스탬프에는 각각 `/fd SHA256`과 `/tr … /td SHA256`을 적용합니다.

- `Afterbell.exe`를 먼저 서명합니다. [NSIS의 제거 프로그램 생성 단계](https://nsis.sourceforge.io/Docs/Chapter5.html#uninstfinalize)에서 `Uninstall.exe`를 서명하고 검증합니다. 마지막에 완성한 설치 프로그램에 서명합니다.
- `signtool verify /pa /all /tw /v`와 [Get-AuthenticodeSignature](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-authenticodesignature)로 서명 유효성, 내장 서명, 인증서 지문과 타임스탬프를 확인합니다. 설치 파일에서 두 실행 파일을 다시 추출해 검사합니다. 서명 도구의 경고도 실패로 처리합니다.

## GitHub Actions에서 실행

프로젝트를 저장소 루트로 사용하는 경우의 선택 사항입니다. 서명용 장비에 직접 접속할 수 있으면 위 명령만으로 빌드할 수 있습니다.

1. `desktop-signing` 환경에 검토자와 기본 브랜치 제한을 설정합니다. 신뢰할 수 있는 워크플로만 접근할 수 있도록 전용 러너를 구성합니다. `self-hosted`와 `afterbell-signing` 라벨을 지정하고 OS 라벨은 `macOS` 또는 `Windows`를 사용합니다. Mac 하나에서 두 아키텍처를 만들 수 있습니다. 러너 서비스 계정에서 키체인 프로필이나 인증서 저장소를 사용할 수 있어야 합니다.
2. 위 네 개의 환경 변수 이름을 GitHub **저장소 변수**로 설정합니다. 서명 후 검증 장비에서도 팀 ID와 게시자 지문을 사용합니다. 개인키와 비밀번호는 저장소 변수에 넣지 않습니다.
3. 기본 브랜치에서 **Afterbell native release checks**의 `sign`을 선택합니다. 전용 러너가 서명한 `review-*` 파일을 깨끗한 Mac 두 대와 Windows에서 다시 검증합니다. 앱과 P2P 검사를 수행하고 Windows는 설치, 재설치, 제거를 실행합니다.
4. 세 플랫폼이 모두 통과하면 같은 실행의 파일에 대해 체크섬과 앱 코드 일치 여부를 대조합니다. `Afterbell-signed`에 설치 파일 세 개와 개별 체크섬, `SHA256SUMS.txt`, `releases.json`을 모읍니다. `review-*`는 중간 결과입니다. 이 작업은 GitHub Release를 게시하거나 다운로드 사이트를 변경하지 않습니다.

최종 파일과 실행 로그를 함께 보관하세요. 배포 전 [출시 절차](release.md)에 따라 버전표와 서명 상태 안내를 갱신하고 실행 검사 결과를 확인합니다.
