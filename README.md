# somedaytalks 쉐도잉

somedaytalks 기사를 **미국/영국 발음으로 읽어 주고, 문장별로 따라 말하는 쉐도잉** 연습을 돕는 설치형 웹 앱(PWA)입니다.
음성은 **기기의 실시간 음성 합성(OS TTS · Web Speech API `speechSynthesis`)** 만 사용합니다. 내려받는 음원 파일이 없어 앱 전체가 **오디오 0KB**로 가볍고, 내장 기사 2편과 직접 붙여넣은 내 기사 모두 같은 방식으로 읽습니다. 한 번 열어 두면 인터넷 없이도 실행됩니다.

- 공개 주소: https://lunaleelig-droid.github.io/Shadowing/
- 자매 앱(단어 퀴즈): https://github.com/lunaleelig-droid/vocab-quiz

## 기능

- **발음 선택**: `미국 · US` / `영국 · UK` 악센트 전환, 기기에 설치된 영어 보이스 선택
  - 발음 패널의 배지에는 항상 `OS TTS (기기 음성)`이 표시됩니다.
  - **아이폰 Enhanced/Premium 보이스 자동 우선 선택** — US는 `Allison (Enhanced)` › `Samantha (Enhanced)` › `Ava (Enhanced)` › `Zoe (Enhanced)` …, UK는 `Serena (Enhanced)` › `Daniel (Enhanced)` › `Stephanie (Enhanced)` › `Kate (Enhanced)` › `Oliver (Enhanced)` … 순으로 자동 추천합니다. Enhanced/Premium 음성은 기본(compact) 음성보다 항상 먼저 고르고, 품질이 같을 때만 위 이름 순서를 따릅니다. 직접 다른 보이스를 고르면 그 선택이 저장됩니다.
- **속도 조절**: 0.6× ~ 1.5× 프리셋과 0.5× ~ 1.8× 세밀 슬라이더(0.05 단위) — 읽는 도중에 바꾸면 현재 문장을 새 속도로 다시 읽습니다
- **재생 모드**
  - `연속 읽기`: 문단을 끝까지 이어서 낭독
  - `쉐도잉 (문장 멈춤)`: 한 문장을 읽고 따라 말할 시간만큼 멈췄다가 다음 문장으로 이동
    - 따라 말하기 대기: 자동 / 2초 / 4초 / 6초 / 8초
    - 문장 반복: 1회 / 2회 / 3회 / 무한
- **재생 조작**: 이전 · 다시 듣기 · 재생/일시정지 · 다음 (대기 중에도 바로 조작 가능), 문장을 탭하면 그 문장부터 재생
- **기사 목록**: 내장 기사 2편(Psychology Today · Someday Talks 2026-12-26 공유 글) + 검색(제목 · 본문)
- **기사 추가**: 영어 본문을 붙여넣거나 `.txt` / `.md` 파일로 올려 내 기사로 저장 (빈 줄로 문단 구분)
- **JSON 백업**: 내 기사와 설정(발음·속도·모드·대기·반복)을 내보내기 / 불러오기
- **기사 초기화 · 전체 초기화**: 기사 행의 `초기화`는 그 기사의 따라 말하기 위치(진행률)를 지우고, `전체 초기화`는 내 기사 전체와 모든 진행률을 지웁니다.
- **오프라인 실행**: 서비스 워커(`sw.js`)가 앱 파일(HTML·CSS·JS·아이콘)만 캐시해 두어 오프라인에서도 열림. 음성은 기기 안에서 실시간으로 합성하므로 캐시할 음원이 없습니다.
- 모든 경로가 상대 경로(`./`)라서 GitHub Pages의 하위 주소(`/Shadowing/`)에서도 그대로 동작

## 아이폰 보이스 설정 팁 (Enhanced / Premium)

아이폰 기본 보이스(Samantha compact 등)보다 훨씬 자연스러운 음성을 쓰려면:

1. **설정 › 접근성 › 콘텐츠 읽기 › 음성 › 음성**
2. **English**에서 원하는 보이스를 내려받기 (용량이 커서 Wi‑Fi 권장)
   - 미국 발음(US): **Allison (Enhanced)** 권장 — 그다음 `Samantha (Enhanced)`, `Ava (Enhanced)`, `Zoe (Enhanced)`, `Joelle (Enhanced)`, `Noelle (Enhanced)`
   - 영국 발음(UK): **Serena (Enhanced)** 권장 — 그다음 `Daniel (Enhanced)`, `Stephanie (Enhanced)`, `Kate (Enhanced)`, `Oliver (Enhanced)`
3. 앱으로 돌아와 새로고침하면 목록이 갱신되고, **자동 추천**이 가장 위의 Enhanced 보이스를 골라 줍니다. (보이스 드롭다운에서 직접 고를 수도 있습니다.)

참고

- iPhone은 Safari 탭과 홈 화면 앱의 저장 공간이 분리되어 있습니다. 내 기사를 옮기려면 기사 목록 시트 아래의 **JSON 백업 저장** 후 홈 화면 앱에서 **JSON 불러오기**를 하세요.
- 음성은 기기의 음성 기능을 쓰므로 **무음 모드**에서 소리가 나지 않을 수 있습니다.
- iPhone은 사용자 제스처(재생 버튼) 뒤에만 음성을 시작할 수 있어, 처음 한 번은 화면의 **재생** 버튼을 눌러야 합니다.

## 홈 화면에 추가 (설치)

- **iPhone · iPad (Safari)**: 사이트를 연 뒤 공유 버튼 → **홈 화면에 추가**
- **Android (Chrome)**: 메뉴(⋮) → **앱 설치** (또는 홈 화면에 추가)
- 한 번 열어 두면 이후에는 인터넷 없이도 홈 화면 아이콘으로 실행됩니다.

## 개인 정보

- 내 기사와 설정은 서버로 전송되지 않으며, **사용자의 기기 브라우저 localStorage에만** 저장됩니다.
- 계정·로그인이 없고, 앱은 외부 서버와 통신하지 않습니다. 음성 합성도 기기 안에서 이루어집니다.

## 파일 구성

| 파일 | 설명 |
|---|---|
| `index.html` | 앱 화면 본체 |
| `styles.css` | 화면 스타일 |
| `app.js` | 핵심 로직(문장 분리·보이스 선택·쉐도잉 엔진)과 UI |
| `articles.js` | 기본 내장 기사 2편 (제목·본문만, 음원 메타 없음) |
| `manifest.webmanifest` | PWA 매니페스트 (앱 이름·아이콘·`scope: "./"`·standalone 설정) |
| `sw.js` | 서비스 워커 (cache-first 오프라인 앱 셸, 이전 버전 캐시 자동 정리, `scope: "./"`) |
| `icon-192.png` / `icon-512.png` | 앱 아이콘 |
| `icon-maskable-512.png` | Android 마스커블 아이콘 |
| `apple-touch-icon.png` | iOS 홈 화면 아이콘 |

앱 파일을 수정한 뒤 배포할 때는 `sw.js`의 `CACHE_VERSION`을 올려 주세요(예: `v1.2.0` → `v1.2.1`). 다음에 앱을 열 때 새 오프라인 캐시를 받습니다.

## 음성·보이스 관리 규칙 (저장소)

- **음원 파일을 저장소에 넣지 않습니다.** 예전 v1.1.x의 `audio/*.mp3`(US·UK 신경망 음성 4개, 약 7MB)는 v1.2.0에서 삭제했고, `sw.js`의 activate가 기기에 남아 있던 옛 `someday-shadowing-v1.1.x` 캐시(MP3 포함)를 자동으로 지웁니다.
- 내장 기사와 내 기사는 같은 OS TTS 경로를 쓰므로, 기사별 음원·타임스탬프 메타가 필요 없습니다. `articles.js`에는 기사 데이터(`id`, `builtin`, `title`, `subtitle`, `source`, `blocks`)만 둡니다.
- 보이스 우선순위는 `app.js`의 `ACCENT_FAVORITES`(이름 순서)와 `scoreVoice`(품질 점수 — Premium > Enhanced > Natural/Siri/Google > 기본)에서 관리합니다. 목록을 바꾸면 스모크 테스트의 보이스 선택 항목도 함께 갱신하세요.
