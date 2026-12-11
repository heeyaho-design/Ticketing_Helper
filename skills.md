# Skill 목록

각 Skill의 본문은 `.claude/skills/<이름>/SKILL.md`에 있다. 이 파일은 목록과 사용 시점만 정리한다. Skill을 추가·삭제하거나 이름을 바꾸면 이 표도 함께 고친다.

| Skill | 사용 시점 | 실행 방식 |
|---|---|---|
| `verify-extension` | 확장 코드·manifest·패키지 목록·`web_site/script.js`를 바꾼 뒤 | 자동 또는 `/verify-extension` |
| `package-extension` | 배포 zip이 필요할 때 | 사용자만 `/package-extension`으로 실행 |
| `ticketing-site` | 예매 사이트 추가, 이름·주소·호스트명 변경 | 자동 또는 `/ticketing-site` |
| `performance-api` | 공연 목록 API 요청·응답 형식 변경, Apps Script 소스 가져오기·배포 | 자동 또는 `/performance-api` (push·배포는 명령마다 사용자 승인) |
| `schedule-alarm-change` | 일정 필드, 알림 시점·문구·기본값, 알람 동작 변경 | 자동 또는 `/schedule-alarm-change` |
| `doc-sync` | PRD·AGENTS.md와 코드 차이 점검, prd.md 10장 갱신 | 자동 또는 `/doc-sync` |

## 함께 쓰는 순서

- 코드를 바꾸는 Skill(`ticketing-site`, `performance-api`, `schedule-alarm-change`)은 마지막에 `verify-extension`을 실행한다.
- 기능을 구현하거나 바꾼 뒤에는 `doc-sync`로 문서의 [구현 차이] 표시를 갱신한다.
- `package-extension`은 `verify-extension`을 먼저 통과해야 한다.
