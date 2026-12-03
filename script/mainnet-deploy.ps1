# SaveEZ REAL mainnet deployment. This SPENDS REAL ETH (about 0.001) from the deployer wallet.
# Run it only after mainnet-dry-run.ps1 passed. From PowerShell:
#   powershell -ExecutionPolicy Bypass -File C:\SaveEz\script\mainnet-deploy.ps1
# It loads C:\SaveEz\.env into this run only (never prints the RPC URL), asks you to type DEPLOY,
# then sends the deployment with --broadcast --slow. If it stops halfway, run it again with -Resume.

param(
  [string]$Deployer = "0x39Ce87Ac4b331c9BB2bD024399052E2DeA73A786",
  [switch]$Resume
)

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

if (-not (Test-Path ".env")) { Write-Host "No .env file in $root." -ForegroundColor Red; exit 1 }
if (-not (Test-Path "deployments\robinhood.dryrun.json")) {
  Write-Host "No passing dry run found (deployments\robinhood.dryrun.json). Run mainnet-dry-run.ps1 first." -ForegroundColor Red
  exit 1
}

Get-Content ".env" | Where-Object { $_ -match '^\s*[A-Z][A-Z0-9_]*\s*=' } | ForEach-Object {
  $k, $v = $_ -split '=', 2
  Set-Item "Env:$($k.Trim())" $v.Trim().Trim('"').Trim("'")
}

$need = "ROBINHOOD_RPC_URL", "FEE_RECIPIENT", "KEEPER_ADDRESS", "SIP_FEE_BPS", "BORROW_FEE_BPS", "EARN_FEE_BPS"
foreach ($n in $need) { if (-not (Get-Item "Env:$n" -ErrorAction SilentlyContinue).Value) { Write-Host "$n is missing in .env" -ForegroundColor Red; exit 1 } }

Write-Host ""
Write-Host "REAL MAINNET DEPLOYMENT (Robinhood Chain, chain 4663). This spends real ETH." -ForegroundColor Yellow
Write-Host "  Deployer        $Deployer"
Write-Host "  Fee wallet      $env:FEE_RECIPIENT   (fixed forever)"
Write-Host "  Bot (keeper)    $env:KEEPER_ADDRESS   (fixed forever)"
Write-Host "  Fees (bps)      SIP $env:SIP_FEE_BPS, borrow $env:BORROW_FEE_BPS, earn $env:EARN_FEE_BPS   (fixed forever)"
Write-Host ""
$answer = Read-Host "Type DEPLOY to send it, anything else to stop"
if ($answer -cne "DEPLOY") { Write-Host "Stopped. Nothing was sent."; exit 1 }

$env:CONFIRM_MAINNET = "I understand this costs real money"
try {
  if ($Resume) {
    forge script script/DeployRobinhood.s.sol --rpc-url robinhood --account saveez-robinhood --sender $Deployer --resume --slow
  } else {
    forge script script/DeployRobinhood.s.sol --rpc-url robinhood --account saveez-robinhood --sender $Deployer --broadcast --slow
  }
} finally {
  Remove-Item Env:CONFIRM_MAINNET -ErrorAction SilentlyContinue
}
