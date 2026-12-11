---
name: performance-api
description: Apps Script 공연 목록 API의 요청·응답 형식을 web_site에 반영하거나, Apps Script 소스를 clasp로 가져오고 수정·배포할 때 사용한다. 배포와 push는 사용자의 명시적 승인이 있을 때만 한다.
---

# 공연 목록 API (Apps Script)

## 현재 상태 (2026-12-11 기준)

- 호출하는 곳은 `web_site/script.js` (`requestPerformancePage`, `validatePerformanceListResponse`) 한 곳이다. 사이드 패널은 2026-12-11부터 공연 목록을 호출하지 않는다.
- 웹앱 URL 상수 `PUBLICAI_API_URL`도 `web_site/script.js`에만 있다.
- 요청·응답 계약은 `prd.md` 4.4 "공연 목록"에 정리되어 있다.
- **Apps Script 소스는 저장소에 없다.**
  - 이 계정에서 `clasp list` 결과가 비어 있었다. 스프레드시트에 연결된 스크립트이거나 다른 계정 소유일 수 있지만 **미확인**이다.
  - 다음 내용도 미확인이며 문서와 코드에 추측해 쓰지 않는다: 데이터 출처, 키 보관 방식, 할당량

## A. 응답 형식 변경을 클라이언트에 반영

1. 바뀐 응답의 실제 샘플을 사용자에게 받는다. 샘플이 없으면 필드를 추측해 만들지 않는다.
2. `web_site/script.js`의 `validatePerformanceListResponse`를 수정한다.
3. 다음 상태를 각각 다른 문구로 표시하는지 확인한다: 실패(`success !== true`, HTTP 오류, JSON 해석 실패, `accounts.google.com` 리다이렉트), 빈 목록, 형식 오류.
4. 외부 데이터는 `textContent`로 넣고, URL은 `http/https`인지 검사한 뒤에만 쓴다 (`getSafeHttpUrl`).
5. 호출 횟수를 점검한다. 웹사이트의 "전체" 탭은 총 개수를 구하려고 여러 페이지를 요청한다 (`findPerformanceTotals`). 응답에 `totalCount`가 있으면 이 추가 요청이 생기지 않는다.
6. `prd.md` 4.4의 계약을 갱신하고 `verify-extension` skill을 실행한다.

웹앱 URL이 바뀌면 `web_site/script.js`의 `PUBLICAI_API_URL`을 수정한다. 확장은 이 API를 호출하지 않으므로 `manifest.json`에 Google 호스트 권한이 없다. 확장에서 다시 호출하게 되면 권한 추가가 필요하다.

## B. Apps Script 소스를 저장소에 가져오기 (보류 중, 사용자 요청 시에만)

clasp 3.4.1 기준이다.

1. `clasp show-authorized-user`로 로그인 상태를 확인한다. 재로그인(`clasp login`)은 사용자가 직접 한다.
2. 사용자에게 Apps Script 편집기 "프로젝트 설정"의 **프로젝트 이름**과 **스크립트 ID**를 받는다.
3. `clasp deployments <스크립트 ID>`(읽기 전용)를 실행해 배포 목록에 `PUBLICAI_API_URL`의 배포 ID(`/macros/s/{배포 ID}/exec`)가 있는지 대조한다. 일치하면 프로젝트 이름을 사용자에게 확인받는다.
4. 확인을 받은 뒤 저장소의 `apps-script/` 폴더에서 `clasp clone <스크립트 ID>`를 실행한다.
5. 받은 파일을 **모두 읽고** 키, 토큰, 비밀번호, 개인 이메일, 스프레드시트 ID 등 비밀값이 코드에 직접 적혀 있는지 검사한다. **하나라도 있으면 즉시 중단하고 보고한다.** git에 추가하지 않는다.
6. 다음 파일을 커밋 대상에서 뺀다. `.clasp.json`, `.clasprc.json`, `*.local.json`, `.env*`는 이미 `.gitignore`에 있다.
   - 대신 scriptId 자리를 비운 `apps-script/.clasp.example.json`을 만든다.
   - `apps-script/.claspignore`로 push 대상을 `*.gs`, `*.js`, `*.html`, `appsscript.json`으로 제한한다.
7. 외부 데이터 출처는 이때 소스에 적힌 URL만 근거로 `prd.md` 4.4와 AGENTS.md의 "미확인"을 갱신한다.

## C. Apps Script 수정과 배포

1. 수정하기 전에 `clasp pull`로 원격 최신본을 받고 `git diff`로 저장소 사본과 비교한다.
2. 키는 `PropertiesService.getScriptProperties()`로 읽고, 코드와 저장소에는 넣지 않는다.
3. 수정한 뒤 `clasp status`로 올라갈 파일 목록을 보여준다.
4. 아래는 운영 중인 웹앱을 바꾸므로 **명령마다 사용자에게 승인을 받는다.**
   - `clasp push`
   - `clasp version "<설명>"`
   - `clasp redeploy <기존 배포 ID> -V <버전>`: 기존 배포를 갱신해 URL을 유지한다.
5. `clasp deploy`로 새 배포를 만들지 않는다. 새 배포는 URL이 바뀌므로 사용자가 명시적으로 원할 때만 하고, 그 경우 A의 URL 변경 절차를 따른다.
6. 배포한 뒤 확인(사용자 승인 후): 브라우저나 `curl`로 `?action=list&state=ongoing&page=1`을 호출해 응답이 계약과 맞는지 본다.

## 하지 않는 것

- `~/.clasprc.json` 읽기
- 사용자 승인 없는 push·배포
- git commit
