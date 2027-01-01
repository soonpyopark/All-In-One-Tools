# All In One Tools

![All-In-One-Tools](assets-src/logo-all-in-one-tools.png)

![실행 화면](assets-src/screenshot-home.png)

로컬 전용 Electron 도구 모음입니다. 로그인·회원·웹 접속 없이 이 PC에서만 동작하며, **기능만 추가**하면 된다. 플러그인 API 확장은 이 저장소에서 이어가고, 이전 소스는 [All-In-One-Tools-legacy](https://github.com/soonpyopark/All-In-One-Tools-legacy) 에 보관합니다.

본체 기능: 매크로 & 화면 캡처, 이미지 자르기 & PDF 저장, OCR 변환(PDF & 이미지), USB 카메라 녹화(Windows), 런처, 시간 & 알람, Windows 시스템 관리(Windows 전용), 플러그인 관리. 엑셀·한글·PDF 도구와 날짜 계산기, 서브넷 계산기, 파일명 일괄 변경, QR, Movie2GIF, GIF 이어붙이기, 피치·볼륨·MR, All Tools for Work 의 업무·한글 문서 메뉴, 대구교육 연락처 찾기는 공식 플러그인으로 따로 받아 `data/plugins` 에 넣습니다. 다른 HTML 플러그인도 같은 폴더에 넣으면 메뉴가 추가됩니다. PDF 페이지 순서·합치기·서명 등 편집은 [Tiny PDF Editor](https://github.com/soonpyopark/Tiny-PDF-Editor/releases) 를 사용합니다. 런처에는 [출장 경로 찾기(Path Finder)](https://pathfinder-eight-pearl.vercel.app/) 기본 바로가기가 포함됩니다.

## 명령

| 명령 | 설명 |
| --- | --- |
| `npm install` | 최초 1회 |
| `npm run dev` | 실행 (화면 소스를 감시 빌드하고 저장 시 창을 자동 새로고침) |
| `npm run dev:restart` | 중지 후 재기동 |
| `npm run dev:stop` | 이 프로젝트의 Electron 프로세스를 모두 종료 |
| `npm run pack:plugins` | 공식 플러그인 zip 과 `plugins.json` → `release/` |
| `npm run build:release` | Windows MSI + portable zip + 공식 플러그인 zip → `release/` |
| `npm run build:release:mac` | macOS dmg → `release/` (macOS 에서만 실행 가능) |
| `npm run version:bump` | 배포 버전 +1 (`APP_VERSION` `1.0.2.N`, `package.json` `1.0.2-N`). 옵션: `--set=1.1.0.0` `--sync` |
| `npm run publish:release` | 태그·GitHub Release 게시 + 이전 릴리스/태그 정리. 새 릴리스의 `--notes-file=`에는 이번 변경, 이전 릴리스가 있을 때 `--history-summary-file=`에는 `### v1.0.2.0~v1.0.2.7` 같은 범위 제목과 핵심 요약만 작성. 옵션: `--dry-run` `--keep-previous` |
| `npm run update:all` | npm 의존성(`@latest`, 메이저 포함) + Electron + OCR 모델(upstream 해시 바뀌면 핀 갱신) 최신화 (`update_all.bat` 으로도 실행) |
| `npm run build:update_all` | **Windows「배포해줘」빌드**: 최신화 + `build:release` |
| `npm run build:update_all:mac` | **macOS 배포 빌드**: 최신화 + `build:release:mac` |

`update:all` 옵션: `--skip-git`(git pull 생략) `--skip-npm` `--skip-ocr`(OCR 모델 upstream 확인 생략) `--skip-majors`(Electron·electron-builder 만 최신화) `--build`. 로그는 `update_all.bat` 실행 시 `.cache/logs/update-all.log` 에 남는다. OCR 모델만 확인하려면 `node scripts/ensure-ocr-models.mjs --update`.

산출물 이름: `AllTools_<version>_<YYMMDD_HHMMSS>_<arch>.msi`, `AllTools_portable_<version>_<stamp>_<arch>.zip`, `AllTools_<version>_<stamp>_<arch>.dmg`. 공식 플러그인은 `plugins.json`, `AllTools_plugin_<id>.zip`, `AllTools_plugins.zip`.

서버·네트워크 포트가 없다. 화면과 기능 처리는 Electron 내부 통신(IPC)으로만 연결되므로 다른 PC·브라우저에서는 접근할 수 없다. 시작 시 스플래시가 잠깐 보이고, 상단 설정 아이콘 왼쪽의 물음표 아이콘을 눌러도 같은 형태의 정보 창을 연다. 상단 로고와 앱 이름을 누르면 홈으로 이동한다. 기본적으로 창을 닫으면 종료되며, 실행 중에 다시 실행해 여러 개를 동시에 띄울 수 있다. 환경설정에서 「닫으면 트레이로 보내기」를 켜면 창을 닫아도 트레이에 남고, 다시 실행하면 숨겨 둔 창이 다시 열린다. Windows 작업표시줄 아이콘은 `com.alltools.app` AppUserModelID 와 exe 내장 아이콘을 쓰도록 맞춰 두었다(재부팅 후 기본 아이콘으로 풀리는 현상 완화).

관리자 권한으로 실행하면 탐색기에서 드래그앤드롭으로 파일을 넣는 것이 Windows 보안(UIPI) 때문에 막힐 수 있다. 「파일 추가」「폴더 추가」 버튼은 그대로 된다.

## 구조

- `main.js`, `preload.cjs` — Electron 진입점 (API 호출과 파일/폴더 선택 등 네이티브 기능은 preload 로 노출, 메인에서 요청 출처 검증). 시작·정보 스플래시는 `electron/splash.js`
- `electron/devRenderer.js` — 개발 시 화면을 `.dev-dist/` 로 감시 빌드 (운영은 `dist/` 를 파일로 로드)
- `electron/api/coreApi.js` — 기본 API (앱 정보, 설정, 업데이트 확인)
- `electron/modules/*` — 기능별 API (변환, 이미지 자르기·PDF 저장·PDF 정리, OCR, QR, 매크로 & 화면 캡처, 파일명 일괄 변경, 엑셀 비교·병합, 한글 파일 병합, 시계·알람, Windows 시스템 관리 등)
- Windows 시스템 관리: Windows 빌드에서만 메뉴에 표시. 제어판·컴퓨터관리·서비스·작업 스케줄러 바로가기(DnD 순서), 화면보호기 끄기 토글, 로컬 계정 비밀번호 변경, BitLocker 잠금·해제(관리자 권한).
- 엑셀(Excel) 비교: 두 파일의 지정 컬럼으로 키를 맞춰 일치/불일치 행을 결과 시트에 색으로 표시. `.xls`/`.xlsb` 는 PC에 Excel이 있으면 서식을 유지해 옮긴다.
- 엑셀 파일 병합: 시트로 모으기·아래로 이어 붙이기·같은 이름 시트끼리·지정 시트·키로 가로 결합·폴더 경로 시트. 파일 1개(여러 시트)만으로도 이어 붙이기 가능. 원본 글꼴·색·테두리·숫자 형식·병합 셀을 유지하고, `.xls`/`.xlsb` 는 PC에 Excel이 있으면 서식을 유지해 옮긴다. 첨부 목록의 시트·행·열 수는 「시트 정보 엑셀 저장」으로 내려받을 수 있다.
- 한글 파일 병합: HWP·HWPX를 순서대로 합침(Windows · 한컴 한글 COM). 용지 방향은 파일별로 유지.
- QR 코드 생성기: Tiny QRcode Generator 와 같이 보내기(텍스트·URL → 단색 QR, 긴 텍스트 QRT1 압축) / 받기(화면 영역 드래그 → QR 인식)를 지원한다.
- OCR 변환(PDF & 이미지): [Tiny PDF Editor](https://github.com/soonpyopark/Tiny-PDF-Editor/releases) 와 같은 PP-OCRv5 ONNX(`electron/ocr/`)로 검색 가능 글자 층을 붙인다. 이미지는 PDF 로 변환한 뒤 OCR 한다. 기본 한국어·영어, 다른 언어는 옵션(모델 다운로드). 모델은 `ocr/models/` (`npm run prepare:ocr`).
- 파일명 일괄 변경: 이름 변환은 화면(`shipped-plugins/rename/ops.js`)에서 미리보기로 만들고, 실제 변경은 `rename.apply`(`electron/modules/rename.js`)가 전부 검증한 뒤 임시 이름을 거쳐 적용한다. 마지막 적용은 "실행 취소"로 되돌릴 수 있다. 목록 순서는 맨위/위/아래/맨아래·목록 정렬로 조정한다.
- 시간 & 알람: 현재 시각·타이머·알람. 목록에서 수정·저장 가능. 다른 메뉴에 있어도 알림이 울린다.
- `electron/capture/*` — 매크로 & 화면 캡처: 화면·창·영역 캡처(`screenCapture.js`), 영역 선택 오버레이(`regionPicker.*`), 매크로 실행기(`macroRunner.js`, 키보드·마우스는 nut.js), 프리셋 저장(`presets.js` → `macros.json`)
- `electron/settingsService.js` — 설정 저장
- `shared/*` — 메인/화면 공용 코드 (`constants.js` 에 앱 이름·버전)
- `src/` — React 화면. `src/lib/apiClient.js` 가 API 클라이언트 (`window.frame.api` → IPC `api:call` → `dispatchApi`)

## 기능 추가 방법

1. 화면: `src/features/<id>/` 를 만들고 `src/features/registry.js` 에 한 줄 등록 (2개 이상이면 사이드바 표시)
2. 서버 API: `electron/modules/<name>.js` 에서 `defineApi(이름, 핸들러)` 로 등록하고 `electron/modules/index.js` 에 추가
3. 화면에서 호출: `api('이름', 본문)`
4. 파일은 업로드하지 않고 `window.frame.pickOpenFiles` 로 로컬 경로를 받아 처리하며, 결과는 로컬 폴더에 저장한다.
5. 환경설정 항목 추가: `src/components/settings/GeneralSettingsPanel.jsx` 에 섹션 추가

## 플러그인

홈은 **즐겨찾기**, **기본 프로그램**, **사용자 플러그인**으로 나뉜다. 런처 카드는 매크로 & 화면 캡처 바로 왼쪽에 둔다. 별표한 메뉴 카드는 원래 칸에서 빠져 즐겨찾기 칸에 현재 메뉴 순서로 옮겨지고, 각 칸은 접었다 펼 수 있다. 처음 실행과 메뉴 초기화 때는 플러그인 관리가 즐겨찾기에 들어 있다. 사이드 메뉴는 **기본 프로그램**과 **플러그인**으로 나뉜다. 이미지 자르기 & PDF 저장과 OCR 변환(PDF & 이미지)은 본체에 남아 있다.

배포본에는 공식 플러그인이 들어 있지 않다. 엑셀 파일 병합, 엑셀(Excel) 비교, 한글 파일 병합, PDF 용량 줄이기, PDF 중복페이지 정리와 날짜 계산기 등 공식 도구, All Tools for Work 메뉴, 대구교육 연락처 찾기는 GitHub Release 의 플러그인 zip 으로 따로 받고, **플러그인 관리**에서 설치하면 `data/plugins/<id>/` 에 들어간다. 공식 화면 원본은 저장소의 `shipped-plugins/<id>/` 에 있다. 개발 실행에서는 처음 한 번만 그 원본을 사용자 플러그인 폴더로 넣는다. 기존 메뉴 id 는 유지한다. Work 의 마크다운 변환은 이 앱의 Movie2GIF id `convert` 와 겹치지 않게 `kordoc-convert` 로 넣고, 일괄 변환은 그 화면의 탭으로 둔다. 홈의 **플러그인 관리**에서 공식 플러그인을 받고 사용자 플러그인을 추가·삭제하며, 개발 안내는 앱 안에서 열어 본문을 복사한다. 다른 사람이나 다른 도구가 만든 플러그인은 아래처럼 넣는다.

1. 홈에서 **플러그인 관리**를 연다.
2. **공식 플러그인 모두 받기** 또는 각 줄의 **바로설치**로 공식 플러그인을 설치한다. 각 줄의 **다운로드**는 zip 만 저장하고, 그 파일이나 릴리스의 `AllTools_plugin_<id>.zip`·`AllTools_plugins.zip` 은 **zip에서 추가**로 넣는다.
3. **폴더에서 추가**, **zip에서 추가**, **템플릿으로 만들기**로 다른 플러그인을 넣는다. 사용자 플러그인 폴더에 zip 을 넣어도 설치된다. React 플러그인은 `plugin.json` 과 화면 `.jsx` 가 있어야 하고, HTML 플러그인은 `plugin.json` 과 `index.html` 이 있어야 한다. 폴더 이름은 영문 소문자·숫자·하이픈이다. 새 플러그인 id 는 `개발자이름-기능이름` 형식을 권장한다. 같은 id 가 이미 있으면 이름과 author 가 같을 때만 바꿀지 묻고, 다르면 설치를 멈춘다.
4. 메뉴가 바로 갱신된다. 필요하면 **다시 읽기**를 누른다.

공식 사용자 플러그인 화면은 받은 폴더의 React 파일로 열리고, 기존과 같은 파일 선택·드래그앤드롭·작업 진행 표시를 쓴다. 사용자가 넣은 React 플러그인도 앱이 화면을 열 때 컴파일해서 같은 방식으로 붙인다. 사용자가 넣은 HTML 플러그인 화면은 격리된 창에서 열리고, `window.alltools` 만 사용할 수 있다. 개발 규칙·예제·다른 도구에 붙여 넣을 시작 문구는 **플러그인 관리**의 개발 안내와 저장소의 `plugin-sdk/` 에 있다.

## 데이터 위치

- 개발: `<프로젝트>/data` (설정 `settings.json`)
- portable: exe 옆 `data` (zip 안에 `.portable` 표시 파일 포함)
- 설치형: 사용자 데이터 폴더 아래 `data`
- 매크로 & 화면 캡처의 프리셋은 같은 `data` 폴더의 `macros.json` 에 저장된다. 캡처 이미지의 기본 저장 위치는 `사진/All In One Tools`.
- 알람·음원 경로는 같은 `data` 아래 시계 설정 파일에 저장된다.
- 공식 사용자 플러그인 원본은 `shipped-plugins/<id>/` 에 있다. 배포 때는 `release/plugins.json` 과 플러그인 zip 으로 묶는다. 받은 공식 플러그인과 직접 넣은 플러그인은 `data/plugins/<id>/` 에 둔다. 플러그인별 저장 값은 `plugin-data/<id>/` 에 남는다.
- `APP_DATA_DIR` 환경변수로 재지정 가능

## 앱 이름·버전 바꾸기

`shared/constants.js` 와 `package.json`(name/version/build.appId), `installer/Product.wxs` 의 UpgradeCode 를 새 앱에 맞게 바꾼다.

## 아이콘

- 원본은 `assets-src/icon.svg`(벡터)이고, `build/icon-source.png`(1024)로 렌더해 둔 것에서 `npm run dev`/빌드 시 `scripts/prepare-icons.mjs`가 `build/icon.{png,ico}`, `public/icon.png`, `public/favicon.ico`를 만든다.
- 아이콘을 바꾸려면 `build/icon-source.png`를 교체한 뒤 `node scripts/prepare-icons.mjs`를 실행한다.

## 라이선스

이 프로젝트는 [GNU Affero General Public License v3.0](https://www.gnu.org/licenses/agpl-3.0.html)(**AGPL-3.0**)으로 배포된다. 전문은 저장소 루트의 `LICENSE`를 본다.

OCR 변환(PDF & 이미지) 경로에서 [MuPDF](https://mupdf.com/)(`mupdf`, AGPL-3.0-or-later)를 사용하므로, 바이너리를 배포할 때는 AGPL에 따른 **대응 소스 공개·고지** 의무를 함께 지킨다. PP-OCRv5 ONNX 모델은 Apache-2.0이다.
