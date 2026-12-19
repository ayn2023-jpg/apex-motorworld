# Grand Touring 1:1 developer handoff

Grand Touring 1:1 is an installed Windows x64 game. The release channel is the `grand-touring-v` tags in this repository. Keep `Grand.Touring.Setup.exe` as the release asset name so installed builds can detect it.

## Start here

| Area | Owner |
| --- | --- |
| Native render loop, physics integration, world and vehicle switching | `main.py` |
| UI, Settings, loading milestones, live Garage preview | `engine/frontend.py` |
| Windows title bar, resize hit-testing, window and taskbar icon | `engine/window_chrome.py` |
| GPU setup and live terrain and vehicle rendering | `engine/gpu_pipeline.py`, `shaders/` |
| Background download and installed updates | `engine/updates.py`, `engine/restart-update.ps1` |
| Package and per-user installer | `tools/build-native.ps1`, `installer/grand-touring.iss` |
| Terrain workers, mapped roads and buildings, Japan data | `world/`, `engine/background.py` |
| Existing handling and flight model adapters | `vehicles/`, selected original `dist/*.js` modules |
| Regional and code-based multiplayer lobbies | `net/multiplayer_mqtt.py` |
| Public site | `site/`, `.github/workflows/pages.yml` |

## Build and test

Install Python 3.12 and Inno Setup 6 on Windows. Run `./tools/build-native.ps1 -TestInstaller`. The app is built as a PyInstaller directory image in `build/installed/Grand.Touring`. The consumer package is `dist/Grand.Touring.Setup.exe`. The verification installer uses a separate AppId and registry key. Always give that test installer an explicit disposable destination.

Launch the installed or directory build with `--smoke-test --japan sapporo` and `--smoke-test --vehicle plane --location 1`. To render menu screenshots from source, instantiate the game on a rendercanvas offscreen canvas, select each tab, then allow several frames for ImGui layout. Use a real GLFW window on Windows to verify the title bar, maximize, minimize, resizing, fullscreen, taskbar icon, and keyboard focus. The offscreen test has no native chrome.

The CI release checks install and uninstall with the isolated test installer before publishing from main. Keep the installer AppId stable across product upgrades. Use the game executable name, installer asset name, and update registry key already in the source. Never publish a code-only tag as though it contains an app update. Merge changes from Codex or Gemini into main to run the Windows release workflow. The workflow stamps the shipped version from VERSION plus its run number. Installed copies can only discover a published release with a verified Setup asset.

## Update behavior

The client checks a fixed public release feed, compares version tuples, verifies the GitHub asset SHA-256 and byte count, and stages Setup without touching the installed files. It can download during menu time and apply when the player quits. The restart helper waits for the old process, runs the per-user Setup, checks the installed version, and relaunches only when requested. Existing settings and cache use the original user data directory exposed through Settings → Support. Checkout secrets live on the optional server and never belong in the app or repository.

## Design and service boundaries

The stage panel reflects terrain and model readiness. World uses a map-style backdrop, Garage renders the live vehicle, and Settings, Updates, and Online work independently of world loading. Keep model decoding on workers and GPU uploads bounded. World tiles can stream over the internet. Japan’s seven regions are bundled. Online sync exchanges vehicle state through MQTT, while rendering runs locally. A failed map source should leave the menu usable and offer an offline destination.
