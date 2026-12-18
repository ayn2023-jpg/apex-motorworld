param(
    [string]$Python = "python",
    [switch]$SkipInstall
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot
Push-Location $root
try {
    if (!$SkipInstall) {
        & $Python -m pip install -r requirements-native.txt
        if ($LASTEXITCODE -ne 0) { throw "Native dependency installation failed." }
    }
    $assets = @(
        "shaders;shaders",
        "vehicles/native-course.js;vehicles",
        "vehicles/baked;vehicles/baked",
        "world/native-airports.json;world",
        "dist/gt-airports.json;dist",
        "dist/demo_tiles;dist/demo_tiles",
        "dist/assets/grass-color.webp;dist/assets",
        "dist/assets/credits.txt;dist/assets",
        "dist/assets/cars;dist/assets/cars",
        "dist/assets/aircraft;dist/assets/aircraft",
        "dist/assets/gt-materials;dist/assets/gt-materials"
    )
    foreach ($module in @("data", "collisions", "economy", "tuning", "fleet", "autoland", "physics", "flight", "camera-rig")) {
        $assets += "dist/$module.js;dist"
    }
    $flags = @(
        "--noconfirm", "--onefile", "--windowed", "--name", "GT 1-1",
        "--distpath", "dist", "--workpath", "build/native", "--specpath", "build/native",
        "--collect-all", "py_mini_racer", "--collect-all", "duckdb",
        "--collect-data", "wgpu", "--collect-binaries", "wgpu",
        "--collect-binaries", "glfw",
        "--collect-binaries", "imgui_bundle", "--collect-data", "imgui_bundle"
    )
    foreach ($asset in $assets) {
        $source, $destination = $asset.Split(";", 2)
        if (Test-Path -LiteralPath $source) {
            $sourcePath = (Resolve-Path -LiteralPath $source).Path
            $flags += @("--add-data", "$sourcePath;$destination")
        } else {
            Write-Warning "Skipping missing asset path: $source"
        }
    }
    & $Python -m PyInstaller @flags main.py
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed." }
    $package = Get-FileHash "dist/GT 1-1.exe" -Algorithm SHA256
    "$($package.Hash.ToLowerInvariant())  GT 1-1.exe" | Set-Content -Encoding ascii "dist/GT 1-1.exe.sha256"
} finally {
    Pop-Location
}
