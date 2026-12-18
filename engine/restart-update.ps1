$ErrorActionPreference = 'Stop'
$config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__UPDATE_DATA__')) | ConvertFrom-Json
$notice = Join-Path $config.state 'update-status.txt'
$log = Join-Path $config.state 'installer-update.log'
$registry = 'HKCU:\Software\Grand Touring 1-1'
$launch = $config.current
try {
    $old = Get-Process -Id $config.pid -ErrorAction SilentlyContinue
    if ($old -and !$old.WaitForExit(120000)) { throw 'The game is still closing.' }
    if ((Get-FileHash -LiteralPath $config.staged -Algorithm SHA256).Hash -ne $config.sha) {
        throw 'The staged installer failed checksum verification.'
    }
    $setupArgs = @('/SP-','/SILENT','/SUPPRESSMSGBOXES','/NORESTART','/NORESTARTAPPLICATIONS',
        ('/LOG="{0}"' -f $log))
    $setup = Start-Process -FilePath $config.staged -ArgumentList $setupArgs -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "Setup returned $($setup.ExitCode)." }
    $location = (Get-ItemProperty -LiteralPath $registry).InstallDir
    $candidate = Join-Path $location 'Grand.Touring.exe'
    $gameVersion = (Get-Content -LiteralPath (Join-Path $location '_internal\VERSION') -Raw).Trim()
    if ($gameVersion -ne $config.version -or !(Test-Path -LiteralPath $candidate)) {
        throw 'Setup did not produce the expected version.'
    }
    $launch = $candidate
    Set-Content -LiteralPath $notice -Value "Version $gameVersion installed successfully."
} catch {
    Set-Content -LiteralPath $notice -Value "Update could not be completed. See installer-update.log or run Setup again."
} finally {
    Remove-Item -LiteralPath $config.staged -Force -ErrorAction SilentlyContinue
}
if ($config.relaunch -and (Test-Path -LiteralPath $launch)) {
    Start-Process -FilePath $launch -WorkingDirectory ([IO.Path]::GetDirectoryName($launch))
}
