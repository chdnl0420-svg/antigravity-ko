# Antigravity 한글화 패치

Google Antigravity 데스크톱 앱(Windows)의 화면을 한국어로 바꾸는 비공식 패치예요.
Antigravity 2.35.1 에서 만들고 확인했어요.

## 설치

1. 이 리포를 내려받아요. (`Code` → `Download ZIP` 후 압축 풀기, 또는 `git clone`)
2. Antigravity 를 완전히 종료해요. (트레이 아이콘까지)
3. `install.cmd` 를 더블클릭해요.
4. Antigravity 를 다시 켜면 한국어로 나와요.

Node.js 가 없어도 돼요. 없으면 Antigravity 에 들어 있는 Node 로 실행해요.

### 앱이 업데이트되면

앱의 **업데이트 및 패치**를 누르면 공식 업데이트가 끝난 뒤 패치를 다시 적용하고 Antigravity를 열어요. 설치 폴더의 `ko-patch`에 재적용할 파일을 보관하므로, 처음 내려받은 저장소 폴더를 옮겨도 이 버튼을 쓸 수 있어요.

다른 방법으로 업데이트했다면 앱을 종료하고 `install.cmd`를 다시 실행해 주세요.

### 원래대로 되돌리기

앱을 종료하고 `restore.cmd` 를 실행해요. 처음 설치할 때 원본을 `resources\app.asar.ko-backup` 으로 백업해 둬요.

## 들어 있는 것

- **화면 한글화**: 메뉴, 버튼, 설정, 안내 문구, 에이전트 작업 단계 문구 등 약 3,600개 문구와 760개 템플릿
- **네이티브 메뉴·대화상자 한글화**: 트레이·우클릭 메뉴, 확인 창, 알림
- **모델 메뉴 가격·성능 표시**
  - 모델 ⓘ 에 마우스: 토큰당 단가와 생각 강도별 `성능 · 비쌈` 점수(0~100)
  - 생각 강도 항목에 마우스: 그 강도의 성능·비쌈 점수와 단가
  - 성능 = Artificial Analysis 지능 지수, 비쌈 = 지수 측정 비용(출력 토큰 × 출력 단가)을 고를 수 있는 선택지 중 최고값 100으로 환산
  - 수치는 `data/models.json` (2026-11-26 기준)
- **남은 사용량 게이지**: 입력창의 모델 버튼 옆에 현재 모델 그룹의 남은 사용량(주간·5시간 한도 중 더 적은 쪽)을 동그라미 게이지와 %로 보여 줘요. 누르면 그룹별 주간·5시간 한도를 글자와 가로 게이지, 초기화까지 남은 시간으로 보여 줘요. 1분마다 갱신해요.
- **후속 프롬프트 추천**: Antigravity CLI가 설치돼 있으면, 답변이 끝날 때 최근 대화 텍스트를 CLI의 Gemini 4 Hydrogen 낮음으로 보내 다음 메시지를 추천해요. 빈 입력창에 추천이 보일 때 `Tab`을 누르면 수정할 수 있는 초안으로 들어가요. 초안을 지우거나 앱을 다시 열어도 같은 대화의 같은 답변에는 저장된 추천을 다시 보여줘요. CLI가 없거나 실행에 실패하면 기존 입력창을 그대로 쓸 수 있어요.
- **단계 목록 자동 스크롤**: 펼친 단계 목록(도구 그룹·생각·진행 상황)이 새 단계를 따라 내려가요. 위로 스크롤하면 멈추고, 맨 아래로 내리면 다시 따라가요.
- **에이전트 전역 규칙(선택)**: `install-rules.cmd` 를 실행하면 `%USERPROFILE%\.gemini\config\rules\` 에 두 규칙이 추가돼요.
  - `korean.md`: 답변·계획·검색어를 항상 한국어로
  - `artifacts.md`: 만든 이미지·동영상·GIF·오디오는 채팅에 바로 보여 주고(`![설명](file:///D:/...)`), 그 밖의 산출물은 파일 링크로

에이전트 답변과 내가 쓴 메시지 본문은 번역하지 않아요(문장이 깨지지 않게). 코드 편집기·터미널·입력창 안의 글자도 그대로 둬요.

## 영어로 남은 문구 채우기

앱을 쓰는 동안 번역 못 한 문구가 `%APPDATA%\Antigravity\ko-missing.json` 에 자동으로 모여요.

1. `node missing.js` 로 아직 사전에 없는 문구를 봐요.
2. `data/manual.json` 의 `dict` 에 `"영어 원문": "한글"` 을 추가해요. 값이 바뀌는 문구는 `templates` 에 `"Hello {0}": "{0}님 안녕하세요"` 처럼 넣어요.
3. `node build_dict.js data/chunks` 로 사전을 다시 만들어요.
4. 앱을 종료하고 `install.cmd` 를 실행해요.

## 동작 방식

- 화면은 `resources\bin\language_server.exe` 가 띄우는 웹 화면이라 원문을 직접 고치기 어려워요.
- 대신 `resources\app.asar` 안의 `dist/preload.js` 끝에 번역 스크립트를 붙여, 영어 문구가 화면에 나타나면 사전대로 바꿔요.
- 네이티브 메뉴·대화상자는 `dist/ko_main.js` 가 메인 프로세스에서 번역해요.

| 파일 | 역할 |
|---|---|
| `patch.js` | app.asar 백업·패치·복원 (외부 패키지 없음) |
| `src/renderer_translator.js` | 화면 번역 |
| `src/model_info.js` | 모델 메뉴 가격·성능 표시 |
| `src/autoscroll.js` | 단계 목록 자동 스크롤 |
| `src/usage_gauge.js` | 남은 사용량 게이지·툴팁 (앱의 로컬 RPC `RetrieveUserQuotaSummary` 사용) |
| `src/ko_main.js` | 네이티브 메뉴·대화상자 번역, 미번역 문구 수집 |
| `data/dict.json`, `data/templates.json` | 번역 사전 (`build_dict.js` 가 생성) |
| `data/manual.json` | 직접 고친 번역 (자동 번역보다 우선) |
| `data/chunks/` | 자동 추출·번역 원본 |
| `data/models.json` | 모델 단가·성능 수치 |

## 주의

- Google 과 관계없는 비공식 패치예요. 앱 파일을 고치므로 문제가 생기면 `restore.cmd` 로 되돌려요.
- 가격은 API 공시가 기준이에요. 앱 안에서는 금액 대신 할당량이 차감돼요.
