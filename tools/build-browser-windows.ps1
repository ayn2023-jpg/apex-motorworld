param(
    [Parameter(Mandatory)][string]$ElectronZip,
    [string]$ReleaseVersion = '',
    [switch]$TestInstaller
)

$ErrorActionPreference = 'Stop'
$archive = (Resolve-Path -LiteralPath $ElectronZip).Path
$root = Split-Path $PSScriptRoot
if (!$ReleaseVersion) { $ReleaseVersion = (Get-Content (Join-Path $root 'VERSION') -Raw).Trim() }
if ($ReleaseVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a three-part numeric version.' }
Push-Location $root
try {
    $build = New-Item -ItemType Directory -Path (Join-Path 'build' ("browser-" + [guid]::NewGuid().ToString('N')))
    $runtime = Join-Path $build.FullName 'runtime'
    $game = Join-Path $build.FullName 'game'
    & node 'tools/pack-game.mjs' $game
    if ($LASTEXITCODE -ne 0) { throw 'Game data packaging failed.' }
    Expand-Archive -LiteralPath $archive -DestinationPath $runtime
    Move-Item -LiteralPath (Join-Path $runtime 'electron.exe') -Destination (Join-Path $runtime 'Grand.Touring.exe')
    $app = New-Item -ItemType Directory -Path (Join-Path $runtime 'resources/app')
    Copy-Item -LiteralPath 'desktop/main.cjs','desktop/preload.cjs','desktop/windows-updates.cjs','engine/restart-update.ps1','site/grand-touring.ico' -Destination $app.FullName
    [ordered]@{name='apex-motorworld'; productName='GT 1-1'; version=$ReleaseVersion; main='main.cjs'} |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $app.FullName 'package.json') -Encoding ascii
    if ($env:GITHUB_ENV) { "GT_GAME_SOURCE=$game" >> $env:GITHUB_ENV }
    $marker = Join-Path $build.FullName 'VERSION'
    Set-Content -LiteralPath $marker -Value $ReleaseVersion -Encoding ascii
    $compiler = Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
    if (!$compiler) {
        $compiler = @(
            "${env:ProgramFiles(x86)}/Inno Setup 6/ISCC.exe",
            "$env:ProgramFiles/Inno Setup 6/ISCC.exe",
            "$env:LOCALAPPDATA/Programs/Inno Setup 6/ISCC.exe"
        ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (!$compiler) { throw 'Install Inno Setup 6 to build Windows Setup.' }
    $output = Join-Path $root 'build/browser-setup'
    $flags = @('/DBrowserDemo', "/DGameRoot=$game", "/DBuildRoot=$runtime", "/DAppVersion=$ReleaseVersion", "/DBrowserVersionFile=$marker", "/O$output")
    if ($TestInstaller) { $flags += @('/DTestBuild', '/FGrand.Touring.Setup.Test') }
    & $compiler @flags 'installer/grand-touring.iss'
    if ($LASTEXITCODE -ne 0) { throw 'Windows Setup compilation failed.' }
} finally {
    Pop-Location
}
