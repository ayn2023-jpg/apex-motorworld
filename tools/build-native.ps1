param(
    [string]$Python = "python",
    [switch]$SkipInstall,
    [string]$ReleaseVersion = "",
    [switch]$TestInstaller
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
        "site/grand-touring.ico;site",
        "shaders/surface_pbr.wgsl;shaders",
        "shaders/color_grade.wgsl;shaders",
        "tools/japan-regions.json;tools",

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
        "--noconfirm", "--onedir", "--windowed", "--name", "Grand.Touring", "--icon", (Resolve-Path "site/grand-touring.ico").Path,
        "--distpath", "build/installed", "--workpath", "build/native", "--specpath", "build/native",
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
    $compiler = Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
    if (!$compiler) {
        $candidates = @(
            "${env:ProgramFiles(x86)}/Inno Setup 6/ISCC.exe",
            "$env:ProgramFiles/Inno Setup 6/ISCC.exe",
            "$env:LOCALAPPDATA/Programs/Inno Setup 6/ISCC.exe"
        )
        $compiler = $candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (!$compiler) { throw "Inno Setup 6 is required to build the Windows installer." }
    $app = (Resolve-Path "build/installed/Grand.Touring").Path
    & $compiler "/DAppVersion=$version" "/DBuildRoot=$app" "installer/grand-touring.iss"
    if ($LASTEXITCODE -ne 0) { throw "Windows installer build failed." }
    $package = Get-FileHash "dist/Grand.Touring.Setup.exe" -Algorithm SHA256
    "$($package.Hash.ToLowerInvariant())  Grand.Touring.Setup.exe" | Set-Content -Encoding ascii "dist/Grand.Touring.Setup.exe.sha256"
    if ($TestInstaller) {
        $testOutput = (Resolve-Path build).Path
        & $compiler "/DAppVersion=$version" "/DBuildRoot=$app" "/DTestBuild=1" "/O$testOutput" "/FGrand.Touring.Setup.Test" "installer/grand-touring.iss"
        if ($LASTEXITCODE -ne 0) { throw "Verification installer build failed." }
    }
} finally {
    Pop-Location
}
