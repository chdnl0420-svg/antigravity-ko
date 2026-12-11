---
name: quick-share
description: 사용자가 "퀵셰어로 보내줘", "Quick Share로 전송해줘", "폰으로 이 파일 보내줘" 등 로컬 파일·이미지·영상을 Quick Share로 전송해 달라고 요청할 때 사용한다.
---

# Quick Share 파일 전송 스킬

사용자가 로컬 파일(이미지, 영상, APK, 문서 등)을 Quick Share로 전송해 달라고 요청하면 아래 절차를 따른다.

## 절차

1. **전송할 파일 경로 확인**:
   - 직전 대화 맥락에서 방금 생성·언급된 로컬 파일 경로(들)를 우선 파악한다.
   - 어떤 파일을 보낼지 모호하면 추측하지 말고 사용자에게 파일명이나 경로를 짧게 확인한다.
2. **번들 스크립트 실행**:
   - Windows PowerShell에서 아래 명령으로 `send-quick-share.ps1`를 실행한다 (다중 파일은 인자로 이어서 전달):
     ```powershell
     powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\skills\quick-share\send-quick-share.ps1" "<파일경로1>" "<파일경로2>"
     ```
3. **결과 보고 (한글, 간결하게)**:
   - `status: "SENT"`: 어떤 Quick Share 앱(`google_quick_share` / `samsung_quick_share`)으로 몇 개 파일의 전송 창을 열었는지 알리고, 화면에서 받을 기기(폰/태블릿)를 선택하도록 안내한다.
   - `status: "NOT_INSTALLED"`: 이 PC에 Quick Share가 미설치 상태임을 알리고 공식 설치 링크(`https://www.android.com/better-together/quick-share-app/`)를 안내한다.
   - `status: "FILE_NOT_FOUND"`: 찾을 수 없는 경로를 알려주고 올바른 경로를 확인한다.
