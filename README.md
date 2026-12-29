# somedaytalks 쉐도잉

somedaytalks 기사를 **미국/영국 발음으로 읽어 주고, 문장별로 따라 말하는 쉐도잉** 연습을 돕는 설치형 웹 앱(PWA)입니다.
음성은 기본으로 **기기의 실시간 음성 합성(OS TTS · Web Speech API `speechSynthesis`)** 을 쓰고, 원하면 **Deepgram Aura-2 실시간 WebSocket 스트리밍 TTS(`wss://api.deepgram.com/v1/speak`)** 로 바꿀 수 있습니다. 내려받는 음원 파일이 없어 앱은 **오디오 0KB**이고, 내장 기사 2편과 직접 붙여넣은 내 기사 모두 같은 방식으로 읽습니다. 한 번 열어 두면 인터넷 없이도 실행됩니다(Deepgram 음성은 인터넷 필요).

- 공개 주소: https://lunaleelig-droid.github.io/Shadowing/
- 자매 앱(단어 퀴즈): https://github.com/lunaleelig-droid/vocab-quiz

## 기능

- **발음 선택**: `미국 · US` / `영국 · UK` 악센트 전환, 기기에 설치된 영어 보이스 선택(OS TTS) 또는 Aura-2 보이스 선택(Deepgram)
- **발음 엔진 전환**: `OS TTS (기본)` / `Deepgram Aura-2 (실시간 AI)`
  - OS TTS: 실시간 기기 음성, 음원 파일 0KB, 오프라인 동작
  - **Deepgram Aura-2**: 사용자가 앱 안에 자기 **Deepgram API 키**를 붙여 넣으면 문장마다 WebSocket으로 실시간 합성(linear16 24kHz)해 재생. 다음 문장을 미리 받아 끊김 없이 이어 읽음. 키가 없거나 연결에 실패하면 **OS TTS로 자동 대체**
    - US 보이스: `aura-2-thalia-en`(기본) · `aura-2-asteria-en` · `aura-2-luna-en` · `aura-2-orion-en` · `aura-2-apollo-en`
    - UK 보이스: `aura-2-draco-en`(기본) · `aura-2-pandora-en` (Deepgram 공식 en-GB Aura-2 보이스)
  - API 키는 이 기기 브라우저의 `localStorage`(`somedayShadowing.v1.deepgramKey`)에만 저장되며 **JSON 백업 파일에는 포함되지 않습니다**. 사이트 코드에는 키를 넣지 않습니다.
  - **아이폰 Safari 참고**: iOS Safari는 설정에서 내려받은 Enhanced/Siri 음성을 웹에 노출하지 않습니다. 자연스러운 AI 음성은 Deepgram Aura-2 키를 입력해 사용하세요. (OS TTS는 브라우저가 노출하는 보이스 중 Enhanced/Premium이 있으면 그 보이스를 먼저 고릅니다 — US: Allison › Samantha › Ava …, UK: Serena › Daniel › Stephanie …)
  - **진행 표시 (v1.3.1)**: 재생을 누르면 화면 아래 상태줄에 `⏳ Deepgram 연결 중…` → `🎧 음성 수신 중…` → `Aura-2 재생 중`이 차례로 뜨고, 실패하면 `오류: …`가 그 자리에 보입니다. Deepgram이 6초 동안 아무 응답이 없으면 기다리지 않고 오류를 띄우고 OS TTS로 넘어갑니다.
  - **아이폰 소리 (v1.3.1)**: Aura-2 음성은 `<audio>` 미디어 채널로 재생합니다(첫 탭에서 잠금 해제, `playsinline`). 그래서 아이폰 **무음 모드**에서도 소리가 나고, Web Audio가 잠겨 조용히 멈추는 문제가 없습니다. (Web Audio는 대체 경로로 남아 있습니다.)
- **문장 이어 읽기 안정화 (v1.3.3)**: 앞 문장이 끝나고 다음 문장이 시작될 때, `<audio>` 요소가 **이전 문장의 버퍼를 그대로 물고 다시 재생하는 문제**를 고쳤습니다. 문장마다 `pause()` → `src` 제거 → `load()` 로 미디어 파이프라인을 완전히 비운 뒤 새 WAV를 넣고, **`canplay`(로드 완료) 뒤에 한 번만** `play()` 합니다. 또 문장 사이에 45 ms 틈을 두고(문장이 끝난 이벤트 안에서 곧바로 다음 오디오를 시작하지 않음), 앞뒤 3~5 ms 페이드를 넣어 첫 음절이 더듬거나 같은 발음이 두 번 들리지 않게 했습니다. 이미 들린 문장은 Web Audio 대체 재생으로 **처음부터 다시 읽지 않습니다**. (Deepgram 이 한 문장의 오디오를 홀수 바이트로 쪼개 보내도 16-bit 경계가 어긋나지 않게 이어 붙이고, `Flushed` 뒤에 늦게 도착한 프레임은 버립니다.)
- **속도 조절**: 0.6× ~ 1.5× 프리셋과 0.5× ~ 1.8× 세밀 슬라이더(0.05 단위) — 읽는 도중에 바꾸면 현재 문장을 새 속도로 다시 읽습니다 (Aura-2는 재생 속도 `playbackRate`로 적용)
- **재생 모드**
  - `연속 읽기`: 문단을 끝까지 이어서 낭독
  - `쉐도잉 (문장 멈춤)`: 한 문장을 읽고 따라 말할 시간만큼 멈췄다가 다음 문장으로 이동
    - 따라 말하기 대기: 자동 / 2초 / 4초 / 6초 / 8초
    - 문장 반복: 1회 / 2회 / 3회 / 무한
- **재생 조작**: 이전 · 다시 듣기 · 재생/일시정지 · 다음 (대기 중에도 바로 조작 가능), 문장을 탭하면 그 문장부터 재생 (Aura-2는 일시정지 후 재개하면 현재 문장을 처음부터 다시 재생)
- **기사 목록**: 내장 기사 2편(Psychology Today · Someday Talks 2026-12-26 공유 글) + 검색(제목 · 본문)
- **기사 추가**: 영어 본문을 붙여넣거나 `.txt` / `.md` 파일로 올려 내 기사로 저장 (빈 줄로 문단 구분)
- **JSON 백업**: 내 기사와 설정(발음·속도·모드·대기·반복·발음 엔진·Aura 보이스)을 내보내기 / 불러오기 — **Deepgram API 키는 백업에 포함되지 않음**
- **기사 초기화 · 전체 초기화**: 기사 행의 `초기화`는 그 기사의 따라 말하기 위치(진행률)를 지우고, `전체 초기화`는 내 기사 전체와 모든 진행률을 지웁니다. 둘 다 Aura-2 메모리 캐시를 즉시 비웁니다.
- **새로고침 버튼 (v1.3.2)**: 아이폰 홈 화면 앱(PWA standalone)에는 브라우저 새로고침 버튼이 없어서, 상단 오른쪽에 작은 `↻` 버튼을 두었습니다. 누르면 서비스 워커 업데이트를 확인(`reg.update()`)하고 새 버전이 있으면 바로 활성화(`SKIP_WAITING`)한 뒤 페이지를 새로고침해 최신 버전을 받아옵니다. **저장된 Deepgram API 키·설정·내 기사·따라 말하기 위치(localStorage)는 그대로 유지**되고, 오프라인이면 새로고침하지 않고 상태줄에 `오프라인 상태예요. 인터넷 연결 후 다시 눌러 주세요.` 안내만 띄웁니다.
- **오프라인 실행**: 서비스 워커(`sw.js`)가 앱 파일(HTML·CSS·JS·아이콘)만 캐시해 두어 오프라인에서도 열림. 음성은 기기 안에서(OS TTS) 또는 Deepgram WebSocket으로(온라인) 실시간 합성이므로 캐시할 음원이 없습니다.
- 모든 경로가 상대 경로(`./`)라서 GitHub Pages의 하위 주소(`/Shadowing/`)에서도 그대로 동작

## Deepgram Aura-2 키 설정

1. Deepgram 콘솔에서 API 키를 발급받습니다.
2. 앱의 **발음** 패널에서 **Deepgram Aura-2** 엔진을 고르고, `Deepgram API 키` 입력 칸에 키를 붙여 넣은 뒤 **키 저장**을 누릅니다. (입력 칸은 비밀번호 마스킹되며 `보기`로 잠깐 확인할 수 있습니다.)
3. 상태 배지: `Deepgram 키 없음` → `Deepgram 키 저장됨 · ••••1234` → 첫 재생이 성공하면 `Aura-2 연결됨 · ••••1234`. 연결 실패 시 `연결 실패 · OS TTS 대체`로 바뀌고 그 기사는 OS TTS로 이어 읽습니다.
4. 키 지우기: **키 지우기** 버튼 → `localStorage`에서 즉시 삭제

- 요청 한도(Deepgram 공식): 문장당 2,000자, 연결당 분당 2,400자, Flush 20회/60초, 연결 60분. 앱은 **문장마다 짧은 WebSocket 연결(Speak → Flush → Close)** 을 열고 다음 문장 1개를 미리 받아 두므로 이 한도 안에서 동작합니다.
- 브라우저에서는 `Authorization` 헤더 대신 Deepgram 공식 방식인 `Sec-WebSocket-Protocol: token, <API 키>` 하위 프로토콜로 인증합니다.

## 아이폰 보이스 설정 팁

- **iOS Safari는 설정에서 내려받은 Enhanced/Siri 음성을 웹(Web Speech API)에 노출하지 않습니다.** 그래서 아이폰에서는 보이스 목록에 기본(compact) 음성만 보이고, Enhanced/Premium 보이스를 내려받아도 앱에서 자동으로 선택되지 않습니다.
- 자연스러운 AI 음성이 필요하면 위의 **Deepgram Aura-2** 키를 입력해 사용하세요.
- OS TTS를 쓰는 다른 브라우저에서는 브라우저가 노출하는 보이스 중 Enhanced/Premium/Natural을 먼저 고릅니다.

참고

- iPhone은 Safari 탭과 홈 화면 앱의 저장 공간이 분리되어 있습니다. 내 기사를 옮기려면 기사 목록 시트 아래의 **JSON 백업 저장** 후 홈 화면 앱에서 **JSON 불러오기**를 하세요. (Deepgram API 키는 백업에 없으므로 홈 화면 앱에서 한 번 더 입력하세요.)
- OS TTS 음성은 기기의 음성 기능을 쓰므로 **무음 모드**에서 소리가 나지 않을 수 있습니다. Deepgram Aura-2(Web Audio)는 무음 모드에서도 재생됩니다.
- iPhone은 사용자 제스처(재생 버튼) 뒤에만 음성을 시작할 수 있어, 처음 한 번은 화면의 **재생** 버튼을 눌러야 합니다.

## 홈 화면에 추가 (설치)

- **iPhone · iPad (Safari)**: 사이트를 연 뒤 공유 버튼 → **홈 화면에 추가**
- **Android (Chrome)**: 메뉴(⋮) → **앱 설치** (또는 홈 화면에 추가)
- 한 번 열어 두면 이후에는 인터넷 없이도 홈 화면 아이콘으로 실행됩니다.

## 개인 정보

- 내 기사와 설정은 서버로 전송되지 않으며, **사용자의 기기 브라우저 localStorage에만** 저장됩니다.
- Deepgram Aura-2를 켜고 재생할 때만, 읽을 **문장 텍스트**와 API 키가 Deepgram `wss://api.deepgram.com/v1/speak`로 전송됩니다(합성 목적). 이 앱은 자체 서버·로그인·광고가 없습니다.
- Deepgram API 키는 `localStorage`의 별도 키(`somedayShadowing.v1.deepgramKey`)에만 보관되고, 화면·상태 배지에는 끝 4자리만 표시되며, **JSON 백업 파일에는 절대 포함되지 않습니다**. 저장소 코드에도 키를 넣지 않습니다.
- OS TTS 모드에서는 음성 합성이 기기 안에서 이루어지고 외부로 아무것도 전송되지 않습니다.

## 파일 구성

| 파일 | 설명 |
|---|---|
| `index.html` | 앱 화면 본체 |
| `styles.css` | 화면 스타일 |
| `app.js` | 핵심 로직(문장 분리·보이스 선택·쉐도잉 엔진)과 UI |
| `articles.js` | 기본 내장 기사 2편 (제목·본문만, 음원 메타 없음) |
| `manifest.webmanifest` | PWA 매니페스트 (앱 이름·아이콘·`scope: "./"`·standalone 설정) |
| `sw.js` | 서비스 워커 (v1.3.3: 네트워크 우선 + 실패 시 캐시, `SKIP_WAITING` 메시지, 이전 버전 캐시 자동 정리, `scope: "./"`) |
| `icon-192.png` / `icon-512.png` | 앱 아이콘 |
| `icon-maskable-512.png` | Android 마스커블 아이콘 |
| `apple-touch-icon.png` | iOS 홈 화면 아이콘 |

앱 파일을 수정한 뒤 배포할 때는 `sw.js`의 `CACHE_VERSION`을 올리고, `index.html`의 `styles.css?v=`·`articles.js?v=`·`app.js?v=` 값과 `sw.js`의 `APP_SHELL` 쿼리도 함께 올려 주세요(예: `v=133` → `v=134`). 서비스 워커는 v1.3.1부터 **네트워크 우선**이라 다음에 앱을 열 때 항상 최신 HTML/JS를 받고, 인터넷이 없을 때만 캐시를 씁니다. 홈 화면 앱에서는 상단 `↻` 버튼(v1.3.2)으로 언제든 최신 버전을 다시 받을 수 있습니다.

## 음성·보이스 관리 규칙 (저장소)

- **음원 파일을 저장소에 넣지 않습니다.** 예전 v1.1.x의 `audio/*.mp3`(US·UK 신경망 음성 4개, 약 7MB)는 v1.2.0에서 삭제했고, `sw.js`의 activate가 기기에 남아 있던 옛 `someday-shadowing-v1.1.x` 캐시(MP3 포함)를 자동으로 지웁니다. v1.3.0의 Deepgram Aura-2 오디오는 문장별로 그때그때 메모리에서만 받아 쓰고 캐시하지 않습니다.
- **API 키를 저장소 코드에 절대 넣지 않습니다.** 키는 앱 안 입력 칸 → `localStorage`의 `somedayShadowing.v1.deepgramKey`에만 저장됩니다. `settings` 객체에는 키가 없고, JSON 백업(`buildBackupSettings`/`stripSecretFields`)에도 키·토큰이 들어가지 않습니다.
- 내장 기사와 내 기사는 같은 재생 경로를 쓰므로, 기사별 음원·타임스탬프 메타가 필요 없습니다. `articles.js`에는 기사 데이터(`id`, `builtin`, `title`, `subtitle`, `source`, `blocks`)만 둡니다.
- OS TTS 보이스 우선순위는 `app.js`의 `ACCENT_FAVORITES`(이름 순서)와 `scoreVoice`(품질 점수 — Premium > Enhanced > Natural/Siri/Google > 기본)에서 관리합니다. Deepgram Aura-2 보이스 목록은 `AURA2_VOICES`(공식 `developers.deepgram.com/docs/tts-models` 표 기준)에서 관리합니다. 목록을 바꾸면 스모크·Deepgram 테스트 항목도 함께 갱신하세요.
