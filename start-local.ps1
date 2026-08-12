$ErrorActionPreference = "Stop"

$projectDirectory = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $projectDirectory

$nodeVersion = node --version
if (-not $nodeVersion) {
  throw "Node.js was not found. Install Node.js 24 or newer."
}

$majorVersion = [int](($nodeVersion -replace '^v', '').Split('.')[0])
if ($majorVersion -lt 24) {
  throw "Current Node.js version is $nodeVersion. Node.js 24 or newer is required."
}

Write-Host "Starting LDXP Radar at http://127.0.0.1:3210" -ForegroundColor Green
Write-Host "If no token is configured, open the page and use the credential button." -ForegroundColor Cyan
node --env-file-if-exists=.env.local server.mjs
