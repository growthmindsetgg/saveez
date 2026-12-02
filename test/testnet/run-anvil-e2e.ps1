# SaveEZ testnet stack: end-to-end run on a LOCAL anvil chain with the testnet chain id (46630).
# TEST MONEY, NO VALUE. Nothing is sent to any real network: everything goes to http://127.0.0.1:8546.
#
# What it does:
#   1. starts `anvil --chain-id 46630 --port 8546` in the background,
#   2. broadcasts script/DeployRobinhoodTestnet.s.sol with anvil's public dev key (account 0 deploys,
#      account 1 is the keeper),
#   3. broadcasts test/testnet/TestnetE2E.s.sol phase 1 (faucet, buy, keeper-run plan, borrow/repay, earn,
#      gift, payroll SIP share, sell),
#   4. moves anvil's clock one day, runs the price bot (keeper key, 1% nudge) and phase 2 (second keeper
#      buy, stop earning with interest),
#   5. stops anvil.
# Broadcast logs go to cache/anvil-broadcast (ignored by git) and the record to
# deployments/robinhood-testnet.anvil.json, so the real testnet files are never touched.
#
#   6. sets one price (cents), switches the feeds to real timestamps and back, then a dry run (nothing sent) and a
#      second full deployment on the same chain (a redeploy, with the deployer's nonce far from zero).
# Run from the repository root:  powershell -ExecutionPolicy Bypass -File test/testnet/run-anvil-e2e.ps1
# Add -KeepRecord to keep deployments/robinhood-testnet.anvil.json (deleted at the end otherwise).
param([switch]$KeepRecord)

$ErrorActionPreference = "Stop"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $root

# Find foundry (anvil, forge, cast) even when this window's PATH lacks it (foundryup puts it in ~/.foundry/bin).
if (-not (Get-Command anvil -ErrorAction SilentlyContinue)) {
    foreach ($dir in @((Join-Path $HOME ".foundry\bin"), (Join-Path $HOME "bin"))) {
        if (Test-Path (Join-Path $dir "anvil.exe")) { $env:PATH = "$dir;$env:PATH"; break }
    }
}
if (-not (Get-Command anvil -ErrorAction SilentlyContinue)) { throw "anvil not found: install Foundry (foundryup)" }

$rpc = "http://127.0.0.1:8546"
# anvil's public dev keys (mnemonic "test test test test test test test test test test test junk"). Local only.
$deployerKey = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
$keeperKey = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
$keeperAddr = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"

$names = @("TESTNET_DEPLOYER_PRIVATE_KEY", "TESTNET_KEEPER_ADDRESS", "TESTNET_FEE_RECIPIENT", "TESTNET_SIP_FEE_BPS",
    "TESTNET_BORROW_FEE_BPS", "TESTNET_EARN_FEE_BPS", "TESTNET_MAX_PRICE_AGE", "TESTNET_KEEPER_MAX_SLIPPAGE_BPS",
    "TESTNET_DEPLOYMENTS_FILE", "TESTNET_E2E_PHASE", "TESTNET_PRICE_BOT_PRIVATE_KEY", "TESTNET_NUDGE_BPS",
    "TESTNET_SET_SYMBOL", "TESTNET_SET_PRICE_CENTS", "TESTNET_ALWAYS_FRESH", "TESTNET_DRYRUN_FILE", "FOUNDRY_BROADCAST")
$saved = @{}
foreach ($n in $names) { $saved[$n] = [Environment]::GetEnvironmentVariable($n, "Process") }

function Invoke-Step([string]$label, [scriptblock]$cmd) {
    Write-Host "== $label"
    & $cmd
    if ($LASTEXITCODE -ne 0) { throw "$label failed (exit $LASTEXITCODE)" }
}

$anvil = $null
try {
    $anvil = Start-Process -FilePath "anvil" -ArgumentList "--chain-id", "46630", "--port", "8546", "--silent" -PassThru -WindowStyle Hidden
    $ready = $false
    for ($i = 0; $i -lt 60; $i++) {
        try {
            $id = (& cast chain-id --rpc-url $rpc 2>$null)
            if ($id -eq "46630") { $ready = $true; break }
        } catch {}
        Start-Sleep -Milliseconds 500
    }
    if (-not $ready) { throw "anvil did not start on $rpc" }

    # Explicit values for every setting, so nothing is taken from .env by mistake.
    $env:TESTNET_DEPLOYER_PRIVATE_KEY = $deployerKey
    $env:TESTNET_KEEPER_ADDRESS = $keeperAddr
    $env:TESTNET_FEE_RECIPIENT = "0x90F79bf6EB2c4f870365E785982E1f101E93b906"
    $env:TESTNET_SIP_FEE_BPS = "15"
    $env:TESTNET_BORROW_FEE_BPS = "10"
    $env:TESTNET_EARN_FEE_BPS = "10"
    $env:TESTNET_MAX_PRICE_AGE = "93600"
    $env:TESTNET_KEEPER_MAX_SLIPPAGE_BPS = "100"
    $env:TESTNET_DEPLOYMENTS_FILE = "deployments/robinhood-testnet.anvil.json"
    $env:TESTNET_DRYRUN_FILE = "deployments/robinhood-testnet.anvil.dryrun.json"
    $env:FOUNDRY_BROADCAST = "cache/anvil-broadcast"
    foreach ($n in @("TESTNET_PRICE_BOT_PRIVATE_KEY", "TESTNET_NUDGE_BPS", "TESTNET_SET_SYMBOL", "TESTNET_SET_PRICE_CENTS", "TESTNET_ALWAYS_FRESH")) {
        Remove-Item "Env:$n" -ErrorAction SilentlyContinue
    }

    Invoke-Step "deploy the testnet stack to anvil" { forge script script/DeployRobinhoodTestnet.s.sol --rpc-url $rpc --broadcast }
    $env:TESTNET_E2E_PHASE = "1"
    Invoke-Step "phase 1: faucet, buy, plan, borrow/repay, earn, gift, payroll, sell" { forge script test/testnet/TestnetE2E.s.sol --rpc-url $rpc --broadcast }

    Invoke-Step "move anvil's clock one day" { cast rpc evm_increaseTime 86400 --rpc-url $rpc | Out-Null; cast rpc evm_mine --rpc-url $rpc | Out-Null }

    $env:TESTNET_PRICE_BOT_PRIVATE_KEY = $keeperKey
    $env:TESTNET_NUDGE_BPS = "100"
    Invoke-Step "price bot: keeper nudges every test price by up to 1%" { forge script script/TestnetPrices.s.sol --rpc-url $rpc --broadcast }
    Remove-Item Env:TESTNET_NUDGE_BPS
    Invoke-Step "price bot: keeper pokes every feed" { forge script script/TestnetPrices.s.sol --rpc-url $rpc --broadcast }

    $env:TESTNET_E2E_PHASE = "2"
    Invoke-Step "phase 2: second keeper buy, stop earning" { forge script test/testnet/TestnetE2E.s.sol --rpc-url $rpc --broadcast }

    Remove-Item Env:TESTNET_E2E_PHASE
    $env:TESTNET_SET_SYMBOL = "SPY"
    $env:TESTNET_SET_PRICE_CENTS = "40000"
    Invoke-Step "price bot: set tSPY to 400.00 (real ticker accepted)" { forge script script/TestnetPrices.s.sol --rpc-url $rpc --broadcast }
    $env:TESTNET_SET_SYMBOL = "tSPY"
    $env:TESTNET_SET_PRICE_CENTS = "73341"
    Invoke-Step "price bot: set tSPY back to 733.41 (test ticker)" { forge script script/TestnetPrices.s.sol --rpc-url $rpc --broadcast }
    Remove-Item Env:TESTNET_SET_SYMBOL, Env:TESTNET_SET_PRICE_CENTS
    $record = Get-Content $env:TESTNET_DEPLOYMENTS_FILE -Raw | ConvertFrom-Json
    $spy = (& cast call $record.tSPYFeed "latestAnswer()(int256)" --rpc-url $rpc).Split(" ")[0]
    if ($spy -ne "73341000000") { throw "tSPY price not set: $spy" }
    $env:TESTNET_ALWAYS_FRESH = "false"
    Invoke-Step "price bot: feeds report real timestamps" { forge script script/TestnetPrices.s.sol --rpc-url $rpc --broadcast }
    $fresh = (& cast call $record.tSPYFeed "alwaysFresh()(bool)" --rpc-url $rpc)
    if ($fresh -ne "false") { throw "alwaysFresh not switched off" }
    $env:TESTNET_ALWAYS_FRESH = "true"
    Invoke-Step "price bot: feeds always fresh again" { forge script script/TestnetPrices.s.sol --rpc-url $rpc --broadcast }
    Remove-Item Env:TESTNET_ALWAYS_FRESH, Env:TESTNET_PRICE_BOT_PRIVATE_KEY

    $firstFactory = $record.vaultFactory
    Invoke-Step "dry run of the deployment (nothing sent)" { forge script script/DeployRobinhoodTestnet.s.sol --rpc-url $rpc }
    if (-not (Test-Path $env:TESTNET_DRYRUN_FILE)) { throw "dry run did not write $env:TESTNET_DRYRUN_FILE" }
    $after = Get-Content $env:TESTNET_DEPLOYMENTS_FILE -Raw | ConvertFrom-Json
    if ($after.vaultFactory -ne $firstFactory) { throw "dry run overwrote the broadcast record" }
    Remove-Item $env:TESTNET_DRYRUN_FILE
    Invoke-Step "redeploy: a second full stack on the same chain" { forge script script/DeployRobinhoodTestnet.s.sol --rpc-url $rpc --broadcast }
    $second = Get-Content $env:TESTNET_DEPLOYMENTS_FILE -Raw | ConvertFrom-Json
    if ($second.vaultFactory -eq $firstFactory) { throw "redeploy did not make a new stack" }
    $env:TESTNET_E2E_PHASE = "1"
    Invoke-Step "phase 1 again on the redeployed stack" { forge script test/testnet/TestnetE2E.s.sol --rpc-url $rpc --broadcast }

    Write-Host "ANVIL END-TO-END RUN PASSED (local chain 46630, test money)."
}
finally {
    if ($anvil -and -not $anvil.HasExited) { Stop-Process -Id $anvil.Id -Force }
    foreach ($n in $names) { [Environment]::SetEnvironmentVariable($n, $saved[$n], "Process") }
    Remove-Item "deployments/robinhood-testnet.anvil.dryrun.json" -ErrorAction SilentlyContinue
    if (-not $KeepRecord) { Remove-Item "deployments/robinhood-testnet.anvil.json" -ErrorAction SilentlyContinue }
}
