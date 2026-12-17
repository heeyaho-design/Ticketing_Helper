$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$outputDirectory = Join-Path $root "dist"
$outputArchive = Join-Path $outputDirectory "Ticketing_Helper.zip"
$stagingDirectory = Join-Path $env:TEMP ("ticketing-helper-" + [guid]::NewGuid().ToString("N"))
$extensionDirectory = Join-Path $stagingDirectory "extension"
$runtimeFiles = @(
  "manifest.json",
  "service-worker.js",
  "sidepanel.html",
  "sidepanel.js",
  "sidepanel.css",
  "theme.js",
  "clock-chime.js",
  "server-time.js",
  "time.js",
  "kopis.js",
  "favorites.js",
  "schedule-phases.js",
  "web-schedules.js",
  "web-bridge.js",
  "notification-icon.js",
  "web_site/index.html",
  "web_site/style.css",
  "web_site/theme.js",
  "web_site/favorites-view.js",
  "web_site/script.js",
  "web_site/alarm.js",
  "web_site/logo.png",
  "icons/notification-icon.png",
  "icons/icon-16.png",
  "icons/icon-32.png",
  "icons/icon-48.png",
  "icons/icon-128.png"
)

New-Item -ItemType Directory -Path $extensionDirectory -Force | Out-Null
try {
  foreach ($file in $runtimeFiles) {
    $source = Join-Path $root $file
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
      throw "필수 확장 파일을 찾을 수 없습니다: $file"
    }
    # icons/처럼 하위 폴더에 있는 파일은 같은 폴더 구조로 복사한다.
    $destination = Join-Path $extensionDirectory $file
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination
  }

  New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
  # Windows PowerShell의 Compress-Archive는 하위 폴더 경로를 역슬래시(icons\...)로 저장해
  # Chrome 웹 스토어 등에서 문제가 될 수 있으므로, 항목 이름을 슬래시(icons/...)로 직접 만든다.
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  if (Test-Path -LiteralPath $outputArchive) {
    Remove-Item -LiteralPath $outputArchive -Force
  }
  $archive = [System.IO.Compression.ZipFile]::Open($outputArchive, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    foreach ($file in $runtimeFiles) {
      $entryName = $file -replace "\\", "/"
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $archive,
        (Join-Path $extensionDirectory $file),
        $entryName,
        [System.IO.Compression.CompressionLevel]::Optimal
      ) | Out-Null
    }
  } finally {
    $archive.Dispose()
  }
  Write-Output "배포 압축 파일 생성 완료: $outputArchive"
} finally {
  if (Test-Path -LiteralPath $stagingDirectory) {
    Remove-Item -LiteralPath $stagingDirectory -Recurse -Force
  }
}
