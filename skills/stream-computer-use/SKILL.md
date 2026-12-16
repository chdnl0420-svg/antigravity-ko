---
name: stream-computer-use
description: |
  Gemini Live API 기반 실시간 화면 스트리밍 컴퓨터 사용을 실행하는 명시적 호출 전용 슬래시 명령어.
  호출: `/stream-computer-use <목표>`
  일반 컴퓨터사용 작업에서는 절대 자동 호출하지 않으며, 오직 사용자가 `/stream-computer-use`로 직접 호출했을 때만 실행한다.
argument-hint: "<수행할 목표>"
---

# `/stream-computer-use` — 실시간 스트리밍 컴퓨터 사용 (명시적 호출 전용)

## 절대 규칙
1. **명시적 호출 전용**: 일반 데스크톱 조작 요청에서는 절대 `computer_stream_run`을 자동 호출하지 않는다. **오직 사용자가 `/stream-computer-use <목표>`로 명시적으로 호출했을 때만** 이 스킬과 `computer_stream_run`을 사용한다.
2. **목표 확인**: 사용자가 목표를 적지 않고 `/stream-computer-use`만 호출했으면 무엇을 자동 조작할지 한 줄로 먼저 확인한다.

## 실행 절차
1. **사전 상태 확인 (`computer_stream_status`)**:
   - `antigravity-computer-use` MCP의 `computer_stream_status`를 먼저 호출한다.
   - 응답에서 `ready === true`인지 확인한다 (`enabled === true`, `streamingEnabled === true`, `hasApiKey === true` 3가지 모두 충족 필요).
   - `ready !== true`이면 절대 `computer_stream_run`을 호출하지 말고 즉시 중단한 뒤, 아래 설정 경로를 안내한다:
     - `DISABLED`: **설정 > 컴퓨터 사용**을 먼저 켜 주세요.
     - `STREAMING_DISABLED`: **설정 > 컴퓨터 사용 > 스트리밍 컴퓨터 사용** 토글을 켜 주세요.
     - `API_KEY_NOT_CONFIGURED`: **설정 > 컴퓨터 사용 > Gemini API Key**에 Google AI Studio API Key를 입력·저장해 주세요.
2. **스트리밍 세션 실행 (`computer_stream_run`)**:
   - `ready === true`일 때 `computer_stream_run`에 `goal`을 전달해 실행한다.
   - 특정 창이나 모니터를 사용자가 지정한 경우 `windowTitle` 또는 `monitor`를 함께 넘긴다.
   - 기본 상한(`fps: 1.5`, `maxSeconds: 60`, `maxActions: 40`)을 유지하되 사용자가 명시적으로 시간/속도를 요청한 경우에만 허용 범위 내에서 조정한다.
3. **결과 보고 및 `Esc` 긴급 중지 처리**:
   - 실행 완료 후 수행한 액션 수, 소요 시간, 최종 상태 요약을 한국어로 간결하게 보고한다.
   - `EMERGENCY_STOPPED`가 반환되면 사용자가 `Esc` 키로 긴급 중지했음을 알리고 즉시 종료한다(사용자 재개 요청 전까지 `computer_resume`을 임의로 호출하지 않는다).
   - API Key 원문은 어떤 경우에도 출력하거나 재요청 로그에 남기지 않는다.
