param(
    [string]$Python = "python",
    [switch]$SkipInstall,
    [string]$ReleaseVersion = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot
Push-Location $root
try {
    if (!$SkipInstall) {
        & $Python -m pip install -r requirements-native.txt
        if ($LASTEXITCODE -ne 0) { throw "Native dependency installation failed." }
    }
    $version = if ($ReleaseVersion) { $ReleaseVersion } else { (Get-Content VERSION -Raw).Trim() }
    if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "Invalid release version." }
    New-Item -ItemType Directory -Path build/native -Force | Out-Null
    Set-Content -LiteralPath build/native/VERSION -Value $version -Encoding ascii
    $assets = @(
        "build/native/VERSION;.",
        "engine/restart-update.ps1;engine",
        "shaders/surface_pbr.wgsl;shaders",
        "shaders/color_grade.wgsl;shaders",
        "tools/japan-regions.json;tools",
        "dist/assets/hero.jpg;dist/assets",
        "dist/assets/barlow-600.ttf;dist/assets",
        "dist/assets/barlow-condensed-800.ttf;dist/assets",
        "dist/assets/BARLOW-LICENSE.txt;dist/assets",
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
    foreach ($region in @("sapporo", "mutsu", "ajigasawa", "morioka", "miyako", "muroran", "sarabetsu")) {
        $assets += "dist/assets/$region;dist/assets/$region"
    }
    foreach ($module in @("data", "collisions", "economy", "tuning", "fleet", "autoland", "physics", "flight", "camera-rig")) {
        $assets += "dist/$module.js;dist"
    }
    $flags = @(
        "--noconfirm", "--onefile", "--windowed", "--name", "Grand.Touring", "--icon", (Resolve-Path "site/grand-touring.ico").Path,
        "--distpath", "dist", "--workpath", "build/native", "--specpath", "build/native",
        "--collect-all", "py_mini_racer", "--collect-data", "wgpu",
        "--collect-binaries", "wgpu", "--collect-binaries", "glfw",
        "--collect-binaries", "imgui_bundle", "--collect-data", "imgui_bundle"
    )
    foreach ($asset in $assets) {
        $source, $destination = $asset.Split(";", 2)
        $sourcePath = (Resolve-Path -LiteralPath $source).Path
        $flags += @("--add-data", "$sourcePath;$destination")
    }
    & $Python -m PyInstaller @flags main.py
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed." }
    $package = Get-FileHash "dist/Grand.Touring.exe" -Algorithm SHA256
    "$($package.Hash.ToLowerInvariant())  Grand.Touring.exe" | Set-Content -Encoding ascii "dist/Grand.Touring.exe.sha256"
} finally {
    Pop-Location
}
