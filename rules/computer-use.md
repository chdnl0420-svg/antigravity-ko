# 데스크톱 제어 기본 도구 (`antigravity-computer-use` MCP)

- Windows 데스크톱 앱 조작(마우스 이동·클릭·드래그·스크롤, 키보드 입력·단축키, 창 목록 조회·포커스 전환, 멀티 모니터 화면 확인, Quick Share 같은 외부 데스크톱 앱 파일 전송·기기 선택 등)이 필요할 때는 별도 스크립트나 전용 메뉴 대신 **`antigravity-computer-use` MCP 툴을 기본 우선 도구**로 사용한다.
  - 웹 브라우저 내부 조작은 `antigravity-chrome` / `browser` 서브에이전트를 우선 사용하고, 데스크톱 앱·OS UI·창 간 조작은 `antigravity-computer-use`를 사용한다.
- **능동 사용 원칙**: 사용자가 "마우스 클릭해줘", "computer-use 써줘"처럼 직접 도구를 언급하지 않았더라도, **요청된 작업을 완수하는 과정에서 데스크톱 앱·OS UI 조작이 필요하거나 CLI/API만으로 처리할 수 없는 단계가 나오면 AI가 능동적으로 `antigravity-computer-use` MCP를 사용해 작업을 끝까지 처리한다.**
- 마우스 클릭·드래그·입력 전에는 먼저 `computer_screenshot`(또는 `computer_status` / `computer_list_windows`)으로 현재 화면과 멀티 모니터 좌표(`virtualScreen`, `monitors`)를 확인한 뒤 정확한 좌표로 조작한다.
- **`Esc` 긴급 중지 (`EMERGENCY_STOPPED`) 처리**:
  - 조작 응답에서 `EMERGENCY_STOPPED`를 받으면 즉시 현재 자동 조작을 중단하고 사용자에게 상황을 짧게 보고한다.
  - 백그라운드 워커 프로세스는 종료하지 않고 그대로 대기 상태를 유지하며, 사용자의 새 지시나 재개 요청이 있을 때만 `computer_resume`을 호출해 재개한다.
