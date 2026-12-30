$ErrorActionPreference = 'Stop'
$config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__UPDATE_DATA__')) | ConvertFrom-Json
$notice = Join-Path $config.state 'update-status.txt'
$log = Join-Path $config.state 'installer-update.log'
$location = [IO.Path]::GetDirectoryName($config.current)
$file = $null
$ready = $false
$ticket = $config.ticket
if ($ticket) {
    if ($ticket -notmatch '^[a-f0-9]{32}$') { throw 'Invalid update ticket.' }
    $ack = Join-Path $config.state "$ticket.launched"
    $commit = Join-Path $config.state "$ticket.commit"
}
try {
    # Keep write/delete access denied from the last checksum until Setup exits.
    $file = [IO.File]::OpenRead($config.staged)
    $hasher = [Security.Cryptography.SHA256]::Create()
    try {
        $digest = [BitConverter]::ToString($hasher.ComputeHash($file)).Replace('-', '')
    } finally {
        $hasher.Dispose()
    }
    if ($digest -ne $config.sha) {
        throw 'The staged installer failed checksum verification.'
    }
    if ($ticket) {
        [IO.File]::WriteAllText((Join-Path $config.state "$ticket.ready"), $config.version)
        $deadline = [DateTime]::UtcNow.AddSeconds(15)
        while (!(Test-Path -LiteralPath $commit)) {
            if ([DateTime]::UtcNow -ge $deadline) { throw 'The launcher did not authorize restart.' }
            Start-Sleep -Milliseconds 150
        }
    }
    $ready = $true
    $deadline = [DateTime]::UtcNow.AddMinutes(2)
    while (Get-Process -Id $config.pid -ErrorAction SilentlyContinue) {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'The game is still closing.' }
        Start-Sleep -Milliseconds 250
    }
    Set-Content -LiteralPath $notice -Value "Installing GT 1:1 $($config.version)..."
    $setupArgs = @('/SP-','/SILENT','/SUPPRESSMSGBOXES','/NORESTART','/NORESTARTAPPLICATIONS',
        ('/DIR="{0}"' -f $location),
        ('/LOG="{0}"' -f $log))
    $setup = Start-Process -FilePath $config.staged -ArgumentList $setupArgs -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw "Setup returned $($setup.ExitCode)." }
    $gameVersion = (Get-Content -LiteralPath (Join-Path $location '_internal\VERSION') -Raw).Trim()
    if ($gameVersion -ne $config.version -or !(Test-Path -LiteralPath $config.current -PathType Leaf)) {
        throw 'Setup did not produce the expected version.'
    }
    if ($ticket) {
        $package = Get-Content -LiteralPath (Join-Path $location 'resources\app\package.json') -Raw | ConvertFrom-Json
        if ($package.version -ne $config.version) { throw 'The launcher still reports a different version.' }
    }
    if ($config.relaunch) {
        Set-Content -LiteralPath $notice -Value "Opening GT 1:1 $gameVersion..."
        if ($ticket) {
            $game = Start-Process -FilePath $config.current -WorkingDirectory $location -ArgumentList "--gt-updated=$ticket" -PassThru
            $deadline = [DateTime]::UtcNow.AddMinutes(2)
            do {
                Start-Sleep -Milliseconds 250
                if (Test-Path -LiteralPath $ack) {
                    try {
                        if ([IO.File]::ReadAllText($ack) -eq $gameVersion) { break }
                    } catch [System.IO.IOException] {
                        # A writer or scanner can briefly lock the confirmation.
                        if ([DateTime]::UtcNow -lt $deadline) { continue }
                        throw
                    }
                }
                if ($game.HasExited -or [DateTime]::UtcNow -ge $deadline) {
                    throw 'The updated launcher did not confirm startup. Open GT 1:1 from the Start menu.'
                }
            } while ($true)
            Remove-Item -LiteralPath (Join-Path $config.state 'failed-update.txt') -Force -ErrorAction SilentlyContinue
        } else {
            # Legacy desktop updater has no launch ticket.
            Start-Process -FilePath $config.current -WorkingDirectory $location
        }
    }
    Set-Content -LiteralPath $notice -Value "Version $gameVersion installed successfully."
} catch {
    $detail = '{0:u} {1}' -f [DateTime]::UtcNow, $_.Exception.Message
    Add-Content -LiteralPath $log -Value $detail -ErrorAction SilentlyContinue
    Set-Content -LiteralPath $notice -Value "Update could not be completed. $detail"
    if (!$ticket -or $ready) {
        Add-Type -AssemblyName System.Windows.Forms
        [void][Windows.Forms.MessageBox]::Show("$detail`n`nSee $log", 'GT 1:1 update failed')
    }
    exit 1
} finally {
    if ($file) { $file.Dispose() }
    if ($ticket) { Remove-Item -LiteralPath $ack, $commit -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $config.staged -Force -ErrorAction SilentlyContinue
}
