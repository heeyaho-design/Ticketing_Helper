@AGENTS.md

# Claude Code 전용 메모

공통 규칙은 위에서 가져온 AGENTS.md를 따른다. 이 파일에는 AGENTS.md에 없는 작업 정보만 둔다.

## 문서의 [구현 차이] 표시

- AGENTS.md와 prd.md의 **[구현 차이]**는 문서와 코드가 다르다는 표시다. 어느 쪽에 맞출지 정해지지 않았으므로, 사용자 요청 없이 코드나 요구사항을 한쪽에 맞추지 않는다.
- 전체 목록은 prd.md 10장에 있다. 갱신은 `doc-sync` skill로 한다.

## 함께 수정해야 하는 중복 지점

| 대상 | 위치 |
|---|---|
| 알림 기본값 `DEFAULT_NOTIFICATION_SETTINGS` | `service-worker.js`, `sidepanel.js`, `sidepanel.html` 체크박스 |
| 저장소 키 `schedules`, `serverTimeMeasurements` | `service-worker.js`, `sidepanel.js` |
| 예매 사이트 | `server-time.js` `TICKETING_SITES`, `sidepanel.html` 바로가기 버튼 |
| 배포 파일 목록 | `package-extension.ps1` `$runtimeFiles` |
| 관심 공연 검증·병합 규칙, 메시지 type·연결 이름 | `favorites.js`, `web_site/favorites-store.js` |
| 관심 공연 동기화 허용 주소 | `favorites.js` `FAVORITE_SYNC_ALLOWED_ORIGINS`, `manifest.json` `externally_connectable.matches` |
| 확장 ID | `web_site/favorites-store.js` `EXTENSION_ID` (압축해제 확장을 로드한 폴더에 따라 바뀜) |

## 검증 명령

- 문법 검사: `node --check <파일>`. Node 26에서 ES module 파일도 검사된다. 확장의 JS와 `web_site/script.js`가 대상이다.
- 배포 압축: `powershell -NoProfile -File package-extension.ps1` (Windows PowerShell)
- 자동 테스트와 린터는 없다. Chrome에서 확장을 로드하고 동작을 확인하는 것은 자동화되어 있지 않으므로, 결과 보고에 "미실행"으로 구분해 적는다.

## 금지·주의

- `~/.clasprc.json`(clasp OAuth 토큰), `*.local.json`, `.env*`는 열지 않는다.
- git commit, Apps Script push·배포, 배포 압축 생성은 사용자가 요청할 때만 한다.
- Apps Script 소스는 저장소에 없다. 공연 데이터 출처는 미확인 상태로 두고 추측해 쓰지 않는다.

## Skill

Skill 목록과 사용 시점은 skills.md에 있다.

@skills.md
