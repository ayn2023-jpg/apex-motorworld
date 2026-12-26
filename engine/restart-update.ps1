$ErrorActionPreference = 'Stop'
$config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__UPDATE_DATA__')) | ConvertFrom-Json
$notice = Join-Path $config.state 'update-status.txt'
$log = Join-Path $config.state 'installer-update.log'
$registry = 'HKCU:\Software\Grand Touring 1-1'
$launch = $config.current
try {
    $deadline = [DateTime]::UtcNow.AddMinutes(2)
    while (Get-Process -Id $config.pid -ErrorAction SilentlyContinue) {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'The game is still closing.' }
        Start-Sleep -Milliseconds 250
    }
    $hasher = [Security.Cryptography.SHA256]::Create()
    $inputFile = $null
    try {
        $inputFile = [IO.File]::OpenRead($config.staged)
        $digest = [BitConverter]::ToString($hasher.ComputeHash($inputFile)).Replace('-', '')
    } finally {
        if ($inputFile) { $inputFile.Dispose() }
        $hasher.Dispose()
    }
    if ($digest -ne $config.sha) {
        throw 'The staged installer failed checksum verification.'
    }
    $setupArgs = @('/SP-','/SILENT','/SUPPRESSMSGBOXES','/NORESTART','/NORESTARTAPPLICATIONS',
        ('/DIR="{0}"' -f ([IO.Path]::GetDirectoryName($config.current))),
        ('/LOG="{0}"' -f $log))
    $setup = Start-Process -FilePath $config.staged -ArgumentList $setupArgs -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "Setup returned $($setup.ExitCode)." }
    $location = [IO.Path]::GetDirectoryName($config.current)
    $candidate = $config.current
    $gameVersion = (Get-Content -LiteralPath (Join-Path $location '_internal\VERSION') -Raw).Trim()
    if ($gameVersion -ne $config.version -or !(Test-Path -LiteralPath $candidate)) {
        throw 'Setup did not produce the expected version.'
    }
    $launch = $candidate
    Set-Content -LiteralPath $notice -Value "Version $gameVersion installed successfully."
} catch {
    $launch = $null
    $detail = '{0:u} {1}' -f [DateTime]::UtcNow, $_.Exception.Message
    Add-Content -LiteralPath $log -Value $detail -ErrorAction SilentlyContinue
    Set-Content -LiteralPath $notice -Value "Update could not be completed. See installer-update.log or run Setup again."
} finally {
    Remove-Item -LiteralPath $config.staged -Force -ErrorAction SilentlyContinue
}
if (!$launch) { Add-Type -AssemblyName System.Windows.Forms; [void][Windows.Forms.MessageBox]::Show($detail,'Grand Touring update failed'); exit 1 }
if ($config.relaunch -and (Test-Path -LiteralPath $launch)) {
    Start-Process -FilePath $launch -WorkingDirectory ([IO.Path]::GetDirectoryName($launch))
}
