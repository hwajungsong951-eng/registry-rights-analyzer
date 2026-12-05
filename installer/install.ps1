$ErrorActionPreference = 'Stop'

$target = Join-Path $env:LOCALAPPDATA '권리분석'
New-Item -ItemType Directory -Force -Path $target | Out-Null

Copy-Item -LiteralPath (Join-Path $PSScriptRoot '권리분석.html') -Destination $target -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot '사용안내.txt') -Destination $target -Force

$html = Join-Path $target '권리분석.html'
$shortcut = New-Object -ComObject WScript.Shell
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  if (-not $dir) { continue }
  $lnk = Join-Path $dir '권리분석.lnk'
  $s = $shortcut.CreateShortcut($lnk)
  $s.TargetPath = $html
  $s.WorkingDirectory = $target
  $s.Description = '등기부 권리분석'
  $s.Save()
}

Write-Host ''
Write-Host "설치 완료: $target"
Write-Host '바탕화면의 "권리분석" 바로가기를 실행하세요.'
