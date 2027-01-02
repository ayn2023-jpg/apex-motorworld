$ErrorActionPreference = 'Stop'
$previous = Join-Path $env:RUNNER_TEMP 'Liberty-1.10.24.exe'
$url = 'https://github.com/ayn2023-jpg/apex-motorworld/releases/download/grand-touring-v1.10.24/Grand.Touring.Setup.exe'
curl.exe --fail --location --silent --show-error --retry 3 --output $previous $url
if ($LASTEXITCODE -ne 0 -or (Get-FileHash $previous).Hash -ne 'DF1104757A6DE8FA2B900276E576E5676673A49CFEAAC62572053A8549E7597C') { throw 'Public Setup download failed verification.' }
$target = Join-Path $env:RUNNER_TEMP 'Liberty-Public-Upgrade'
$game = Join-Path $target 'Grand.Touring.exe'
$install = Start-Process $previous -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',('/DIR="{0}"' -f $target) -Wait -PassThru
if ($install.ExitCode -ne 0) { throw 'Liberty 1.10.24 installation failed.' }
$env:GT_PROFILE_RUN = [guid]::NewGuid().ToString('N')
$seed = Start-Process $game -ArgumentList '--smoke-test','--seed-profile' -Wait -PassThru
if ($seed.ExitCode -ne 0) { throw 'Could not seed Liberty settings.' }
$staged = Join-Path $env:RUNNER_TEMP 'Liberty-Update.exe'
Copy-Item 'build/browser-setup/Grand.Touring.Setup.exe' $staged
$state = Join-Path $env:LOCALAPPDATA 'GT 101'
New-Item -ItemType Directory -Force $state | Out-Null
$status = Join-Path $state 'update-status.txt'
@{current=$game;staged=$staged;sha=(Get-FileHash $staged).Hash.ToLowerInvariant();state=$state;version=$env:BUILD_VERSION;relaunch=$true} |
    ConvertTo-Json -Compress | node tools/run-upgrade-check.cjs
if ($LASTEXITCODE -ne 0) { throw 'Update handoff failed.' }
$deadline = [datetime]::UtcNow.AddMinutes(4)
do {
    Start-Sleep -Seconds 2
    $result = Get-Content $status -Raw -ErrorAction SilentlyContinue
    if ($result -like '*could not be completed*') { throw $result }
    if ($result -like "*Version $env:BUILD_VERSION installed successfully*") { break }
} while ([datetime]::UtcNow -lt $deadline)
if ($result -notlike "*Version $env:BUILD_VERSION installed successfully*") { throw "No startup confirmation. $result" }
$check = Start-Process $game -ArgumentList '--smoke-test','--check-profile' -Wait -PassThru
if ($check.ExitCode -ne 0) { throw 'The upgraded game did not preserve settings or pass its smoke test.' }
node tools/check-installed-files.mjs "$env:GT_GAME_SOURCE" "$target/resources/game"
if ($LASTEXITCODE) { throw 'Production game files failed byte verification.' }
Write-Output 'Released Liberty upgraded, reopened and preserved its settings.'
