$ErrorActionPreference = "Stop"

$extensionDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
Start-Process -FilePath "explorer.exe" -ArgumentList @($extensionDirectory)

$edgePaths = @()
$edgeCommand = Get-Command "msedge.exe" -ErrorAction SilentlyContinue
if ($edgeCommand) { $edgePaths += $edgeCommand.Source }
if (${env:ProgramFiles(x86)}) { $edgePaths += Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe" }
if ($env:ProgramFiles) { $edgePaths += Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe" }
if ($env:LOCALAPPDATA) { $edgePaths += Join-Path $env:LOCALAPPDATA "Microsoft\Edge\Application\msedge.exe" }
$edgePath = $edgePaths | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

$chromePaths = @()
$chromeCommand = Get-Command "chrome.exe" -ErrorAction SilentlyContinue
if ($chromeCommand) { $chromePaths += $chromeCommand.Source }
if ($env:ProgramFiles) { $chromePaths += Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe" }
if (${env:ProgramFiles(x86)}) { $chromePaths += Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe" }
if ($env:LOCALAPPDATA) { $chromePaths += Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe" }
$chromePath = $chromePaths | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1

if ($edgePath) {
  Start-Process -FilePath $edgePath -ArgumentList @("edge://extensions")
} elseif ($chromePath) {
  Start-Process -FilePath $chromePath -ArgumentList @("chrome://extensions")
} else {
  Write-Host "未自动找到 Chrome 或 Edge。请手动打开 chrome://extensions 或 edge://extensions。" -ForegroundColor Yellow
}

Write-Host "扩展目录：$extensionDirectory" -ForegroundColor Green
Write-Host "打开开发人员模式，点击“加载解压缩的扩展”，然后选择上述目录。" -ForegroundColor Cyan
