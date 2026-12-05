$ErrorActionPreference = 'SilentlyContinue'

$target = Join-Path $env:LOCALAPPDATA '권리분석'
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  if ($dir) { Remove-Item -LiteralPath (Join-Path $dir '권리분석.lnk') -Force }
}
Remove-Item -LiteralPath $target -Recurse -Force

Write-Host ''
Write-Host '권리분석을 삭제했습니다.'
