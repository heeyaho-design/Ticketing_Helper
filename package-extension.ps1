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
  "server-time.js",
  "time.js",
  "favorites.js",
  "notification-icon.js",
  "notification-icon.png"
)

New-Item -ItemType Directory -Path $extensionDirectory -Force | Out-Null
try {
  foreach ($file in $runtimeFiles) {
    $source = Join-Path $root $file
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
      throw "필수 확장 파일을 찾을 수 없습니다: $file"
    }
    Copy-Item -LiteralPath $source -Destination $extensionDirectory
  }

  New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
  Compress-Archive -Path (Join-Path $extensionDirectory "*") -DestinationPath $outputArchive -Force
  Write-Output "배포 압축 파일 생성 완료: $outputArchive"
} finally {
  if (Test-Path -LiteralPath $stagingDirectory) {
    Remove-Item -LiteralPath $stagingDirectory -Recurse -Force
  }
}
