# Afterbell 0.6.2 설치 파일 무결성 확인

2026년 12월 13일 UTC, Linux x64에서 검사했습니다. **설치 파일 세 개의 크기와 SHA-256이 기존 [배포 버전표](../desktop/releases.json)와 일치했습니다.** 검사 과정에서 설치 파일과 버전표를 다시 만들지 않았습니다.

| 대상 | 바이트 | SHA-256 |
| --- | ---: | --- |
| Apple silicon Mac | 121,175,859 | `11e9e6bf507504749a29931203a28f3df652e10db1601ac87c15744caf3b6d63` |
| Intel Mac | 127,143,561 | `4d0e71524d1e0d586e76986b831d13e2d3bf83500bb07de939ac4f54968e10c7` |
| Windows x64 | 146,729,615 | `3ac4abcb3b649a248ca479135eee33f73ea9a40188044ab191ebc9e2eae5ae20` |

## 받은 파일 확인하기

설치 파일이 있는 폴더에서 해당 명령을 실행합니다. Mac은 본인 기기에 해당하는 한 줄을 사용합니다.

```sh
shasum -a 256 Afterbell-0.6.2-macOS-arm64.zip
shasum -a 256 Afterbell-0.6.2-macOS-x64.zip
```

Windows PowerShell에서 다음 명령으로 전체 해시를 봅니다.

```powershell
(Get-FileHash -Algorithm SHA256 -LiteralPath .\Afterbell-0.6.2-Windows-x64-Setup.exe).Hash
```

대소문자와 관계없이 64자 전체를 대조하세요. 다르면 설치를 중단하고 신뢰하는 출처의 버전표와 다운로드 경로를 다시 확인하세요. 이 값은 0.6.2의 위 세 후보에만 적용됩니다.

## 실제 검사 범위

- **다운로드 파일** — 빌드 디렉터리의 원본과 개별 `.sha256`, 전달한 설치 파일, 로컬 HTTP 다운로드 세 건, `Afterbell-0.6.2-site-full.zip`에 포함된 세 파일을 확인했습니다. 각 다운로드는 HTTP 200으로 완료됐고 받은 바이트 수, 파일명, 해시, `releases.json`과 `SHA256SUMS.txt`가 일치했습니다. 운영 도메인이나 CDN은 검사 범위에 포함되지 않습니다.
- **Mac** — 각 ZIP의 CRC, 번들 ID와 버전, 실행 권한, CPU, 프레임워크 링크 및 `CodeResources`에 기록된 리소스 해시 238개씩을 검사했습니다. 별도 검사로 각 빌드의 Mach-O 파일 14개에서 코드 페이지 해시를 다시 계산해 `CodeDirectory`와 대조했습니다. Apple silicon 55,684개, Intel 57,135개가 일치했습니다. 앱 본체의 `Info.plist`와 리소스 목록 해시도 일치했습니다.
- **Windows** — 7-Zip 무결성 검사 후 설치 프로그램과 제거 프로그램의 PE 헤더, `Afterbell.exe`의 x64 아키텍처를 확인했습니다. NSIS 설치 및 제거 프로그램은 x86이고 포함된 앱은 x64입니다.
- **공통 앱** — 세 설치 파일에서 추출한 `app.asar`가 Linux에서 실행한 참조 파일과 바이트 단위로 같았습니다. 9개 내부 파일의 SHA-256과 블록 해시, 소스와 패키지 메타데이터, Mac의 ASAR 헤더 해시를 확인했습니다. 공통 ASAR의 SHA-256은 `e02207b00342c6067092a575d7157c7b69fc28492f8931f889dcc242612900fb`입니다.
- **손상 감지** — 별도 복사본에서 원본과 같은 크기로 한 바이트를 바꾸고 개별 체크섬도 다시 만든 경우 세 대상 모두 거부됐습니다. 파일 잘림, 누락, 심볼릭 링크 대체, Mac 두 대상의 파일 교체도 차단했습니다. 원본은 변경하지 않았습니다.

## 서명 및 실행 범위

기존 후보와의 일치 여부를 확인했습니다. Mac 두 앱의 코드 서명은 `ADHOC`이고 CMS 서명 내용이 비어 있습니다. Linux의 `rcodesign verify`는 두 건 모두 CMS 오류로 종료됐습니다. Windows의 설치·실행·제거 파일에서 `osslsigncode`는 내장 서명을 찾지 못했으며 PE 체크섬 필드가 0이라고 경고했습니다. 이 필드와 위에서 대조한 파일 전체 SHA-256은 별개입니다.

Apple Developer ID와 공증, Windows 게시자 검증은 완료되지 않았습니다. Mac과 Windows에서 직접 설치하거나 실행하지 않았습니다. 배포 전 [서명과 공증](signing.md) 및 [실기기 검사](device-checks.md)가 필요합니다. 서명된 새 파일은 해시가 달라지므로 별도로 기준을 확정합니다.

## 저장소에서 다시 검사하기

[개발 환경](release.md#개발-환경과-검사)을 준비하고 세 파일을 `desktop/dist/`에 두거나 `AFTERBELL_RELEASE_DIR`에 폴더를 지정합니다. 기존 [버전표](../desktop/releases.json)는 그대로 둡니다.

```sh
npm run build:room
npm run check:package-tests
npm run check:packages
npm run --silent check:packages -- --json
```

`npm run check:packages -- /path/to/app.asar`로 별도 참조 파일을 지정할 수 있습니다. `npm run check:candidate`는 패키지 회귀 검사 9개와 전체 자동 검사 178개를 실행한 뒤 설치 파일 내부까지 대조합니다. 로컬 HTTP, 배포 ZIP 사본, Mach-O 코드 페이지와 서명 상태는 이번에 추가로 대조한 항목입니다.
