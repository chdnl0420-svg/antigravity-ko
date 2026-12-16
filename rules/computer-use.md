# 데스크톱 제어 기본 도구 (`antigravity-computer-use` MCP)

- Windows 데스크톱 앱 조작(마우스 이동·클릭·드래그·스크롤, 키보드 입력·단축키, 창 목록 조회·포커스 전환, 멀티 모니터 화면 확인, Quick Share 같은 외부 데스크톱 앱 파일 전송·기기 선택 등)이 필요할 때는 별도 스크립트나 전용 메뉴 대신 **`antigravity-computer-use` MCP 툴을 기본 우선 도구**로 사용한다.
  - 웹 브라우저 내부 조작은 `antigravity-chrome` / `browser` 서브에이전트를 우선 사용하고, 데스크톱 앱·OS UI·창 간 조작은 `antigravity-computer-use`를 사용한다.
- **능동 사용 원칙**: 사용자가 "마우스 클릭해줘", "computer-use 써줘"처럼 직접 도구를 언급하지 않았더라도, **요청된 작업을 완수하는 과정에서 데스크톱 앱·OS UI 조작이 필요하거나 CLI/API만으로 처리할 수 없는 단계가 나오면 AI가 능동적으로 `antigravity-computer-use` MCP를 사용해 작업을 끝까지 처리한다.**
- 마우스 클릭·드래그·입력 전에는 먼저 `computer_screenshot`(또는 `computer_status` / `computer_list_windows`)으로 현재 화면과 멀티 모니터 좌표(`virtualScreen`, `monitors`)를 확인한 뒤 정확한 좌표로 조작한다.
- **화면 예측 가능성에 따른 3단계 자동 배치 판단**:
  - **1액션 (단발)**: 처음 보는 화면, 팝업·창 전환, 로그인, 정밀 클릭처럼 다음 화면을 장담할 수 없을 때.
  - **2~4액션 (`computer_batch` / `batch_actions` 짧은 콤보)**: 실시간 게임(예: 이동+스킬+회피, 2048 2~3수 예측)처럼 속도와 화면 반응이 모두 중요할 때.
  - **5~10액션 (`computer_batch` / `batch_actions` 고정 UI 루틴)**: 폼 입력, 고정 메뉴 이동, 반복 클릭처럼 위치가 고정돼 예측 가능할 때.
- **`Esc` 긴급 중지 (`EMERGENCY_STOPPED`) 처리**:
  - 조작 응답에서 `EMERGENCY_STOPPED`를 받으면 즉시 현재 자동 조작을 중단하고 사용자에게 상황을 짧게 보고한다.
  - 백그라운드 워커 프로세스는 종료하지 않고 그대로 대기 상태를 유지하며, 사용자의 새 지시나 재개 요청이 있을 때만 `computer_resume`을 호출해 재개한다.
- **실시간 스트리밍 컴퓨터 사용 (`computer_stream_run`) 엄격 제한**:
  - 일반 컴퓨터사용 작업에서는 **절대 `computer_stream_run`을 자동 호출하지 않는다.**
  - **오직 사용자가 `/stream-computer-use <목표>`로 명시적으로 호출했을 때만** `computer_stream_status`로 옵션 ON 및 Gemini API Key 설정 여부를 먼저 확인한 뒤 `computer_stream_run`을 실행한다.
  - 미설정(`DISABLED` / `STREAMING_DISABLED` / `API_KEY_NOT_CONFIGURED`)이면 `설정 > 컴퓨터 사용` 안내 후 즉시 중단한다.
- **보안 로그인 자동 입력 (`computer_login_*` / `chrome_login_*`) 필수 사용**:
  - 조작 도중 **로그인이 필요하거나 아이디·비밀번호 입력 화면**을 만나면 **절대 채팅창에 평문 비밀번호를 입력해 달라고 요구하거나 사용자에게 "직접 로그인해 주세요"라고 떠넘기지 않는다.** (`computer_type_text`, `chrome_fill` 등 평문 입력 도구로 비밀번호 입력 금지)
  - **데스크톱 앱 / 컴퓨터사용 (`antigravity-computer-use`)**:
    1. 먼저 `computer_login_list`로 Windows DPAPI 암호화 저장소 목록을 조회한다.
    2. 일치하는 항목(`vaultId`)이 있으면 `computer_login_fill`에 입력란 좌표(`usernameX/Y`, `passwordX/Y`, `submitX/Y` 또는 `pressEnter`)를 전달해 팝업 없이 즉시 자동 로그인한다.
    3. 저장된 항목이 없으면 **반드시 `computer_login_request`**를 호출해 PC 로컬·PC 원격·모바일 채팅창에 **`🔒 [사이트/앱명] 보안 로그인 입력`** 카드를 띄워 사용자가 암호화 모달로 안전하게 입력·재사용 저장하도록 한다.
  - **크롬 확장 (`antigravity-chrome`)**:
    1. 먼저 `chrome_login_list`로 저장된 보안 로그인 목록을 조회한다.
    2. 일치하는 항목이 있으면 `chrome_login_fill`로 즉시 자동 로그인하고, 없으면 **반드시 `chrome_login_request`**로 암호화 입력 모달을 요청한다.
  - **예외**: 2단계 인증(2FA/OTP·SMS 인증번호), CAPTCHA/봇 검증, OAuth 본인인증 팝업·결제만 사용자 개입을 요청한다.
