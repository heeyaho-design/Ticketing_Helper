---
name: verify-extension
description: 크롬 확장 코드, manifest, 패키지 목록, web_site 스크립트를 수정한 뒤 정적 검증을 실행하고 Chrome 수동 확인 항목을 정리한다. 코드 변경 작업을 마무리하기 전이나 사용자가 검증을 요청할 때 사용한다.
---

# 확장 프로그램 변경 검증

저장소 루트에서 Bash(Git Bash)로 실행한다. 이 skill은 파일을 수정하지 않는다.

## 1. 문법 검사

```bash
for f in *.js web_site/script.js; do node --check "$f" && echo "OK $f"; done
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8')); console.log('manifest OK')"
```

## 2. 배포 목록 누락 검사

manifest, `sidepanel.html`, JS import, `chrome.runtime.getURL`이 가리키는 파일이 `package-extension.ps1`의 `$runtimeFiles`에 모두 들어 있는지 확인한다. 임시 파일은 `$TEMP`에 둔다.

```bash
{ grep -ohE 'from "\./[^"]+"' *.js | sed -E 's/from "\.\/(.*)"/\1/'
  grep -ohE '(src|href)="[^":]+"' sidepanel.html | sed -E 's/.*="(.*)"/\1/'
  grep -ohE 'getURL\("[^"]+"\)' *.js | sed -E 's/getURL\("(.*)"\)/\1/'
  node -e "const m=require('./manifest.json');console.log(m.background.service_worker);console.log(m.side_panel.default_path)"
  echo manifest.json; } | sort -u > "$TEMP/ref.txt"
sed -n '/runtimeFiles = @(/,/)/p' package-extension.ps1 | grep -oE '"[^"]+"' | tr -d '"' | sort -u > "$TEMP/allow.txt"
echo "허용 목록에 없음:"; comm -23 "$TEMP/ref.txt" "$TEMP/allow.txt"
echo "허용 목록에만 있음:"; comm -13 "$TEMP/ref.txt" "$TEMP/allow.txt"
```

- "허용 목록에 없음"에 결과가 나오면 배포본이 깨진다. 보고하고, 허용 목록 수정은 사용자에게 확인받는다.
- `web_site/`, 문서, 로컬 설정 파일은 허용 목록에 들어가면 안 된다.

## 3. 규칙 위반 검사

```bash
grep -nE '<script>|<script [^>]*>[^<]|\beval\(|new Function\(' sidepanel.html *.js     # 인라인 스크립트·eval
grep -nE ' on[a-z]+="' sidepanel.html                                                # 인라인 이벤트 핸들러
grep -nE 'innerHTML|outerHTML|insertAdjacentHTML' *.js web_site/script.js             # 문자열 HTML 삽입
grep -nE 'console\.log' *.js web_site/script.js                                       # 디버그 로그 잔재
git grep -nIiE '(api[_-]?key|service[_-]?key|secret|token|password)\s*[:=]' -- . ':!*.md'   # 키 패턴
```

`console.log`는 현재 `web_site/script.js`(`loadPerformances`)에 하나 있다. 새로 생긴 것만 보고하고, 기존 것을 지울지는 사용자에게 묻는다.

## 4. 권한 검토 (manifest가 바뀐 경우)

- `permissions`와 `host_permissions`의 각 항목이 코드에서 실제로 쓰이는지 grep으로 확인한다. 예: `chrome.offscreen`, `chrome.webRequest`
- 사이트 접근은 `optional_host_permissions`에 두고, 측정할 때 현재 호스트만 요청해야 한다. `sidepanel.js`의 `requestServerTimeMeasurement`를 참고한다.
- 새 권한은 왜 필요한지 결과 보고에 적는다.

## 5. 결과 보고 형식

아래 세 칸으로 나눠 보고한다.

- **실행함:** 위 명령과 결과
- **실패/경고:** 파일:줄
- **미실행 (수동 확인 필요):** 변경 범위에 해당하는 항목만 고른다.
  - `chrome://extensions`에서 "압축해제된 확장 프로그램 로드" 후 오류 없음
  - 아이콘을 누르면 사이드 패널이 열림, 표준시가 갱신됨
  - 예매 사이트에서 "측정하기" → 권한 요청 → 측정 결과 또는 실패 사유 표시, 페이지는 새로고침되지 않음
  - 일정 추가·수정·삭제 후 서비스 워커 콘솔에서 `chrome.alarms.getAll()`로 알람 확인
  - 관심 공연 페이지에서 목록 또는 빈 목록 안내가 보이고, 웹사이트와 ♡ 변경이 서로 반영됨
  - 웹사이트를 Live Server(5501)로 열어 목록, 탭, 페이지 이동 확인
