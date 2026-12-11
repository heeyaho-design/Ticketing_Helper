---
name: package-extension
description: package-extension.ps1로 크롬 확장 배포 zip(dist/Ticketing_Helper.zip)을 만들고 내용을 검사한다. 사용자가 직접 요청할 때만 실행한다.
disable-model-invocation: true
---

# 배포 압축 만들기

## 1. 사전 확인

1. `verify-extension` skill을 실행한다. "허용 목록에 없음" 항목이 있거나 문법 오류가 있으면 멈추고 보고한다.
2. `git status --short`로 커밋되지 않은 변경이 있는지 보고한다. 커밋은 하지 않는다.
3. `manifest.json`의 `version`(현재 형식 `0.1.0`)을 올릴지 사용자에게 묻는다. 사용자가 값을 정해 준 경우에만 수정한다.

## 2. 압축

Windows PowerShell에서 실행한다.

```powershell
powershell -NoProfile -File package-extension.ps1
```

실행 정책 때문에 막히면 정책을 바꾸지 말고 사용자에게 알린다.

## 3. 결과 검사

```powershell
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead("dist/Ticketing_Helper.zip")
$zip.Entries.FullName
$zip.Dispose()
```

- 항목이 `$runtimeFiles` 목록과 정확히 같아야 한다. 현재 목록은 9개 파일이다.
- 다음이 들어 있으면 실패로 보고한다: `web_site/`, `*.md`, `.claude/`, `.vscode/`, `*.local.json`, `.env*`, `.clasp*.json`, `dist/`
- 압축 파일 경로, 크기, 파일 목록을 보고한다. `dist/`는 git에서 제외되어 있다.

## 하지 않는 것

- Chrome 웹 스토어 업로드, git commit, git tag
- 허용 목록에 파일을 임의로 추가
