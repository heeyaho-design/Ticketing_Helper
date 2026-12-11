---
name: schedule-alarm-change
description: 티켓팅 일정 데이터(schedules) 필드, 일정 입력 폼, 알림 시점·문구·기본값, chrome.alarms 예약 동작을 바꿀 때 사용한다. 저장 데이터 호환성과 중복 정의 지점을 함께 점검한다.
---

# 일정·알림 변경

## 데이터와 알람 구조 (현재 코드)

- 저장 위치는 `chrome.storage.local`의 `schedules` 배열이다. 스키마는 `prd.md` 4.5를 따른다.
- 시각은 `ticketingAt`에 `YYYY-MM-DDTHH:mm:00+09:00` 형식으로 저장한다. 날짜 계산은 `Asia/Seoul` 포매터로 한국 날짜 기준으로 한다.
- 알람 이름:
  - 일정 알림: `ticketing-notification:{encodeURIComponent(id)}:{키}`
  - 재동기화: `ticketing-server-time-sync`
- 흐름:
  1. 패널이 `schedules`를 저장한다.
  2. 서비스 워커가 `storage.onChanged`에서 바뀐 일정 ID만 골라 `reconcileScheduleAlarms`로 알람을 다시 맞춘다.
  3. 알람이 울리면 `handleScheduleAlarm`이 서버 기준 시각으로 다시 확인한 뒤 알림을 띄운다.
- 서버 시각(UTCTime.app) 기준점이 없으면 알람을 예약하지 않고, 시스템 시각으로 대신하지 않는다 (AGENTS.md).

## 함께 수정할 곳

| 변경 | 파일 |
|---|---|
| 알림 키 추가·삭제·기본값 | `service-worker.js` `DEFAULT_NOTIFICATION_SETTINGS`, `NOTIFICATION_OFFSETS_MS`(분 단위 알림), `NOTIFICATION_MESSAGES`, `getScheduleAlarmDefinitions`(9시 알림) / `sidepanel.js` `DEFAULT_NOTIFICATION_SETTINGS` / `sidepanel.html` `data-notification-setting` 체크박스 / `prd.md` F9 표와 4.5 |
| 알림 문구 | `service-worker.js` `NOTIFICATION_MESSAGES`, `prd.md` F9 표 |
| 일정 필드 추가 | `sidepanel.html` 폼, `sidepanel.js` `getScheduleFormValues`(검증), `saveSchedule`(저장 객체), `editSchedule`(폼 채우기), `validateScheduleList`(필수 필드), `renderScheduleList`(표시) / 알람에 영향이 있으면 `service-worker.js` / `prd.md` 4.5 |
| 상태 분류 (예정·진행 중·종료) | `sidepanel.js` `getScheduleStatus`, `updateScheduleCountdowns`, `SCHEDULE_STATUS_LABELS` |

## 저장 데이터 호환성

- 이미 저장된 일정에는 새 필드가 없다. 읽을 때 기본값으로 보완한다 (예: `getScheduleNotificationSettings` 방식).
- `validateScheduleList`의 필수 필드를 늘리면 기존 데이터 전체가 "올바르지 않음" 오류로 로드되지 않는다. 필수 필드는 늘리지 않는 것을 기본으로 한다.
- `saveSchedule`은 폼에 없는 필드도 기존 값을 그대로 이어받는다 (`venue`, `kopisId`, `notified` 등). 새 필드도 이 방식을 따른다.
- 알림 키 이름을 바꾸면 기존 알람 이름과 저장된 설정이 끊긴다. 이름 변경이 필요하면 옛 키를 읽어 옮기는 방법을 사용자에게 먼저 제안한다.
- 일정 ID(`crypto.randomUUID()`)는 바꾸지 않는다. 알람 연결의 기준이다.

## PRD와 다른 점 (임의로 해소하지 않음)

`prd.md` 10장 참고:
- 알림음과 offscreen 없음
- `notified` 필드를 갱신하지 않음
- F9와 F10이 놓친 알림 처리에서 서로 충돌함
- 과거 시각 저장을 막지 않음

이 항목에 닿는 변경이면 방향을 사용자에게 확인한다.

## 검증

- `verify-extension` skill을 실행한다.
- 미실행 항목으로 보고할 것:
  - 일정을 저장·수정·삭제한 뒤 서비스 워커 DevTools 콘솔에서 `await chrome.alarms.getAll()`로 알람 이름과 `scheduledTime` 확인
  - 몇 분 뒤 시각으로 일정을 만들어 패널을 닫은 상태에서 알림이 한 번만 오는지 확인
  - 브라우저 시간대를 바꿔도 날짜와 시각 표시가 한국 기준으로 유지되는지 확인
