[CmdletBinding()]
param(
  [switch]$CheckOnly,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"

function Get-NodeExecutable {
  $nodeCommand = Get-Command "node.exe" -ErrorAction SilentlyContinue
  if ($nodeCommand) {
    return $nodeCommand.Source
  }

  $candidates = @()
  if ($env:ProgramFiles) {
    $candidates += Join-Path $env:ProgramFiles "nodejs\node.exe"
  }
  if (${env:ProgramFiles(x86)}) {
    $candidates += Join-Path ${env:ProgramFiles(x86)} "nodejs\node.exe"
  }

  return $candidates |
    Where-Object { $_ -and (Test-Path -LiteralPath $_) } |
    Select-Object -First 1
}

function Get-RadarEndpoint {
  param([Parameter(Mandatory = $true)][string]$NodePath)

  $probeScript = @'
import('./src/config.mjs').then(({config})=>console.log(JSON.stringify({host:config.host,port:config.port}))).catch(error=>{console.error(error?.stack||error?.message||String(error));process.exitCode=1});
'@

  $probeOutput = @(& $NodePath "--env-file-if-exists=.env.local" "--input-type=module" "-e" $probeScript 2>&1)
  if ($LASTEXITCODE -ne 0 -or $probeOutput.Count -eq 0) {
    $details = ($probeOutput | ForEach-Object { "$_" }) -join [Environment]::NewLine
    throw "无法读取本机配置。$([Environment]::NewLine)$details"
  }

  try {
    $endpointConfig = ($probeOutput | Select-Object -Last 1 | ForEach-Object { "$_" }) | ConvertFrom-Json
  } catch {
    throw "无法解析本机配置，请检查 .env.local 中的 HOST 和 PORT。"
  }

  $browserHost = [string]$endpointConfig.host
  if ($browserHost -eq "0.0.0.0" -or $browserHost -eq "::") {
    $browserHost = "127.0.0.1"
  }
  if ($browserHost.Contains(":") -and -not $browserHost.StartsWith("[")) {
    $browserHost = "[$browserHost]"
  }

  return "http://${browserHost}:$($endpointConfig.port)"
}

function Test-RadarHealth {
  param([Parameter(Mandatory = $true)][string]$Url)

  try {
    $health = Invoke-RestMethod -Uri "$Url/api/health" -Method Get -TimeoutSec 2
    return $health.ok -eq $true
  } catch {
    return $false
  }
}

function Open-RadarPage {
  param([Parameter(Mandatory = $true)][string]$Url)

  try {
    Start-Process -FilePath $Url | Out-Null
  } catch {
    Write-Host "浏览器未能自动打开，请手动访问：$Url" -ForegroundColor Yellow
  }
}

function Start-BrowserWhenReady {
  param([Parameter(Mandatory = $true)][string]$Url)

  $urlBase64 = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Url))
  $helperScript = @'
$ErrorActionPreference = "SilentlyContinue"
$url = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('__URL_BASE64__'))
for ($attempt = 0; $attempt -lt 120; $attempt++) {
  try {
    $health = Invoke-RestMethod -Uri "$url/api/health" -Method Get -TimeoutSec 2
    if ($health.ok -eq $true) {
      Start-Process -FilePath $url | Out-Null
      exit 0
    }
  } catch {
  }
  Start-Sleep -Milliseconds 500
}
exit 1
'@
  $helperScript = $helperScript.Replace('__URL_BASE64__', $urlBase64)

  $encodedCommand = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($helperScript))
  $powerShellPath = (Get-Process -Id $PID).Path
  if (-not $powerShellPath) {
    $powerShellPath = (Get-Command "powershell.exe" -ErrorAction SilentlyContinue).Source
  }
  if (-not $powerShellPath) {
    Write-Host "浏览器未能自动打开，请在服务启动后手动访问：$Url" -ForegroundColor Yellow
    return
  }

  Start-Process     -FilePath $powerShellPath     -ArgumentList @("-NoLogo", "-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", $encodedCommand)     -WindowStyle Hidden | Out-Null
}

try {
  $projectDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
  Set-Location -LiteralPath $projectDirectory

  Write-Host ""
  Write-Host "链动货源雷达" -ForegroundColor Cyan
  Write-Host "正在检查本机运行环境..." -ForegroundColor DarkGray

  foreach ($requiredFile in @("server.mjs", "package.json", "src\config.mjs")) {
    if (-not (Test-Path -LiteralPath (Join-Path $projectDirectory $requiredFile))) {
      throw "项目文件不完整，缺少：$requiredFile"
    }
  }

  $nodePath = Get-NodeExecutable
  if (-not $nodePath) {
    throw "未找到 Node.js。请先安装 Node.js 24 或更高版本，然后重新双击启动文件。"
  }

  $nodeVersion = ((& $nodePath --version 2>&1) | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $nodeVersion) {
    throw "Node.js 无法运行，请重新安装 Node.js 24 或更高版本。"
  }

  $majorVersion = 0
  $majorVersionText = ($nodeVersion -replace '^v', '').Split('.')[0]
  if (-not [int]::TryParse($majorVersionText, [ref]$majorVersion)) {
    throw "无法识别 Node.js 版本：$nodeVersion"
  }
  if ($majorVersion -lt 24) {
    throw "当前 Node.js 版本为 $nodeVersion，需要 Node.js 24 或更高版本。"
  }

  $radarUrl = Get-RadarEndpoint -NodePath $nodePath
  Write-Host "环境检查通过：Node.js $nodeVersion" -ForegroundColor Green

  $alreadyRunning = Test-RadarHealth -Url $radarUrl
  if ($CheckOnly) {
    if ($alreadyRunning) {
      Write-Host "服务已经运行：$radarUrl" -ForegroundColor Green
    } else {
      Write-Host "服务尚未运行，但已经可以启动：$radarUrl" -ForegroundColor Green
    }
    exit 0
  }

  if ($alreadyRunning) {
    Write-Host "检测到服务已经运行，不再重复启动。" -ForegroundColor Green
    Write-Host "正在打开：$radarUrl" -ForegroundColor Cyan
    if (-not $NoBrowser) {
      Open-RadarPage -Url $radarUrl
    }
    exit 0
  }

  Write-Host "正在启动服务，页面就绪后会自动打开：$radarUrl" -ForegroundColor Green
  Write-Host "请保留此窗口；关闭窗口或按 Ctrl+C 可停止本机服务。" -ForegroundColor Yellow
  Write-Host ""

  if (-not $NoBrowser) {
    Start-BrowserWhenReady -Url $radarUrl
  }

  & $nodePath "--env-file-if-exists=.env.local" "server.mjs"
  $serverExitCode = $LASTEXITCODE

  if ($serverExitCode -eq 0 -or $serverExitCode -eq 130 -or $serverExitCode -eq -1073741510) {
    Write-Host "服务已停止。" -ForegroundColor Cyan
    exit 0
  }

  Write-Host "服务异常退出，退出代码：$serverExitCode" -ForegroundColor Red
  exit $serverExitCode
} catch {
  Write-Host ""
  Write-Host "启动失败：$($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
