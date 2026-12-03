# SaveEZ mainnet DRY RUN. Sends nothing and costs nothing (no --broadcast, on purpose).
# Run it from PowerShell:
#   powershell -ExecutionPolicy Bypass -File C:\SaveEz\script\mainnet-dry-run.ps1
# It loads C:\SaveEz\.env into this run only, says which required settings are present (it never prints
# the RPC URL, which can hold an API key), then runs the deploy script's checks against the live chain.

param([string]$Deployer = "0x39Ce87Ac4b331c9BB2bD024399052E2DeA73A786")

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

if (-not (Test-Path ".env")) {
  Write-Host "No .env file in $root. Copy .env.example to .env, fill it in, and run this again." -ForegroundColor Red
  exit 1
}

# Load KEY=value lines (spaces around '=' and surrounding quotes allowed). Comments and blank lines are skipped.
Get-Content ".env" | Where-Object { $_ -match '^\s*[A-Z][A-Z0-9_]*\s*=' } | ForEach-Object {
  $k, $v = $_ -split '=', 2
  $k = $k.Trim()
  $v = $v.Trim().Trim('"').Trim("'")
  Set-Item "Env:$k" $v
}

$need = "ROBINHOOD_RPC_URL", "FEE_RECIPIENT", "KEEPER_ADDRESS", "SIP_FEE_BPS", "BORROW_FEE_BPS", "EARN_FEE_BPS"
$missing = @()
Write-Host ""
Write-Host "Settings from .env:"
foreach ($n in $need) {
  $val = (Get-Item "Env:$n" -ErrorAction SilentlyContinue).Value
  if (-not $val) { $missing += $n; Write-Host ("  {0,-18} MISSING" -f $n) -ForegroundColor Red; continue }
  # Addresses and fee numbers are public; the RPC URL is never shown.
  $shown = if ($n -eq "ROBINHOOD_RPC_URL") { "set" } else { $val }
  Write-Host ("  {0,-18} {1}" -f $n, $shown)
}
if ($missing.Count -gt 0) {
  Write-Host ""
  Write-Host "Add the missing lines to C:\SaveEz\.env (run: notepad C:\SaveEz\.env), save, then run this again." -ForegroundColor Red
  Write-Host "Each line starts at the beginning, like: ROBINHOOD_RPC_URL=https://rpc.mainnet.chain.robinhood.com"
  exit 1
}

Write-Host ""
Write-Host "Deployer: $Deployer"
Write-Host "Running the DRY RUN. It asks for the deployer wallet password. Nothing is sent." -ForegroundColor Cyan
Write-Host ""

$env:CONFIRM_MAINNET = "I understand this costs real money"
try {
  forge script script/DeployRobinhood.s.sol --rpc-url robinhood --account saveez-robinhood --sender $Deployer
} finally {
  Remove-Item Env:CONFIRM_MAINNET -ErrorAction SilentlyContinue
}
