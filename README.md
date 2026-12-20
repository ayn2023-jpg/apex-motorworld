# Grand Touring 1:1

A Windows driving and flight simulator with city streets, airports, a vehicle garage, and seven offline regions in Japan.

[Windows installer](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe) · [All releases and checksums](https://github.com/ayn2023-jpg/apex-motorworld/releases) · [Project website](https://ayn2023-jpg.github.io/apex-motorworld/) · [Report an issue](https://github.com/ayn2023-jpg/apex-motorworld/issues)

![Grand Touring 1:1 garage](site/screenshots/garage.png)

## Install and play

1. Download **Grand.Touring.Setup.exe** from a `grand-touring-v*` release. Run Setup, then launch **Grand Touring 1-1** from the Start menu.
2. Open **World** to choose a city or switch to Japan for bundled maps. Choose your vehicle in **Garage**.
3. Use **WASD** to drive, **Space** for the handbrake, **C** to change camera, **R** to reset, and **Esc** to return to the menu. In aircraft, use **W/S** for throttle, the arrow keys for pitch and roll, **G** for gear, and **F/V** for flaps.

[World screen](site/screenshots/world.png) · [Updates screen](site/screenshots/updates.png)

## Updates

Open **Updates** to check the installed and available versions. **Update and restart** downloads the Setup package, verifies its size and SHA-256 digest, closes the game, and reopens after installation. With automatic updates enabled, the game can download in the menu and install on exit. Settings and cached map data live outside the installation directory.

If an older build downloads an update but fails to start Setup, close the game and run the [latest Windows installer](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe). Setup reuses the existing installation folder.

The [Windows installer branch](https://github.com/ayn2023-jpg/apex-motorworld/tree/windows-installer) publishes the installed builds. Changes from Codex, Gemini, or another contributor reach the updater when they are included in a successful release on that branch. **main** continues to contain the newer engine and portable development build. Its preview artifacts are available in [Actions](https://github.com/ayn2023-jpg/apex-motorworld/actions).

## Build and contribute

- **Installed Windows build:** check out `windows-installer`, install Python 3.12 and Inno Setup 6, and run `./tools/build-native.ps1 -TestInstaller`. The Setup package is written to `dist/Grand.Touring.Setup.exe`. See the [developer handoff](https://github.com/ayn2023-jpg/apex-motorworld/blob/windows-installer/docs/GEMINI_HANDOFF.md).
- **Newer engine preview:** check out `main` and run `./tools/build-native.ps1` on Windows. Its native code includes the newer terrain, physics, and rendering work.
- **Bug reports:** include the game version, Windows version, GPU, and the steps that reproduce the issue. For installer failures, the installed build writes `installer-update.log` under `%LOCALAPPDATA%\GT 101`.

[License](LICENSE) · [Credits and notices](NOTICE)
