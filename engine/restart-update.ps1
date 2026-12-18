$ErrorActionPreference = 'Stop'
$config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__UPDATE_DATA__')) | ConvertFrom-Json
$current = $config.current
$backup = "$current.previous"
$ready = Join-Path $config.state ("update-" + [Guid]::NewGuid().ToString('N') + ".ready")
$notice = Join-Path $config.state "update-status.txt"
$renamed = $false
try {
    $old = Get-Process -Id $config.pid -ErrorAction SilentlyContinue
    if ($old -and !$old.WaitForExit(120000)) { throw "The previous session is still running." }
    if ((Get-FileHash -LiteralPath $config.staged -Algorithm SHA256).Hash -ne $config.sha) {
        throw "Staged file is invalid."
    }
    if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Force }
    for ($attempt=0; $attempt -lt 30; $attempt++) {
        try {
            [IO.File]::Move($current, $backup)
            $renamed = $true
            break
        } catch [IO.IOException] {
            if ($attempt -eq 29) { throw }
            Start-Sleep -Milliseconds 400
        }
    }
    [IO.File]::Move($config.staged, $current)
    $env:GT_UPDATE_READY = $ready
    $new = Start-Process -FilePath $current -WorkingDirectory ([IO.Path]::GetDirectoryName($current)) -PassThru
    $limit = [DateTime]::UtcNow.AddSeconds(90)
    while ([DateTime]::UtcNow -lt $limit -and !$new.HasExited -and !(Test-Path -LiteralPath $ready)) {
        Start-Sleep -Milliseconds 300
    }
    if (Test-Path -LiteralPath $ready) {
        Remove-Item -LiteralPath $ready -Force
    } elseif ($new.HasExited) {
        throw "The updated game exited during startup."
    } else {
        Set-Content -LiteralPath $notice -Value "Update installed. The previous executable remains available as .previous."
    }
} catch {
    if ($renamed -and (Test-Path -LiteralPath $backup)) {
        if (Test-Path -LiteralPath $current) { Remove-Item -LiteralPath $current -Force }
        [IO.File]::Move($backup,$current)
    }
    Set-Content -LiteralPath $notice -Value "Update could not be applied. The previous build is available."
    Remove-Item Env:GT_UPDATE_READY -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $current) {
        Start-Process -FilePath $current -WorkingDirectory ([IO.Path]::GetDirectoryName($current))
    }
}
