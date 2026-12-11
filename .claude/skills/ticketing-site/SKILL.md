---
name: ticketing-site
description: 티켓팅 예매 사이트 바로가기를 추가하거나, 기존 사이트(NOL, YES24, 티켓링크, 멜론티켓)의 이름·주소·호스트명을 바꿀 때 사용한다.
---

# 예매 사이트 추가·변경

## 시작 전

- 새 주소와 호스트명은 사용자에게 받는다. 추측하거나 검색 결과만 보고 정하지 않는다.
  - PRD 9장에 NOL 통합으로 주소가 바뀔 수 있다는 내용이 있다.
- 사이트 `id`는 저장 데이터의 키로 쓰인다. 다음 두 곳이 `id`에 의존한다.
  - `schedules[].site`
  - `serverTimeMeasurements`의 키
- 기존 `id`를 바꾸거나 지우면 이미 저장된 일정의 예매처가 "예매처 미지정"이나 "기타"로 보이게 된다 (`sidepanel.js` `getScheduleSiteLabel`, `editSchedule`). 그래서 `id`는 유지하고 이름·주소만 바꾸는 것을 기본으로 한다. `id`를 바꿔야 하면 사용자에게 먼저 확인한다.

## 함께 수정할 곳

1. `server-time.js` `TICKETING_SITES` 항목: `{ id, name, url, hostnames }`
   - `hostnames`에는 서버시간 측정 화면에서 사이트 이름으로 표시할 정확한 호스트를 모두 넣는다. `www` 유무도 구분한다.
2. `sidepanel.html` `.site-shortcuts__grid` 버튼: `data-site-id`가 `id`와 같아야 한다.
   - 버튼은 HTML에 직접 적혀 있고 JS가 만들지 않는다.
   - 버튼 문구는 `name`과 다를 수 있다. 예: `YES24 티켓` / `YES24`
3. 일정 폼의 예매처 선택지는 `TICKETING_SITES`로 자동 생성되므로 따로 고칠 필요가 없다.
4. `prd.md` 2장(4. 사이트 바로가기)과 F2의 사이트 목록, F4 예매 사이트 항목의 "4곳" 표현

## 하지 않는 것

- `manifest.json`에 사이트별 `host_permissions`를 추가하지 않는다. 측정 권한은 선택 권한으로 측정할 때만 요청한다 (AGENTS.md).
- 사이트 페이지 자동 조작, 자동 새로고침

## 검증

- `verify-extension` skill을 실행한다.
- 미실행 항목으로 보고할 것:
  - 바로가기 버튼으로 현재 탭이 이동하는지
  - 그 사이트에서 서버시간 측정이 성공하는지, 실패하면 어떤 사유인지 (PRD 9장 "사이트별 측정 가능 여부")
