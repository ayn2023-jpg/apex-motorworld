# Grand Touring 1:1

Drive and fly on Windows. Explore live maps in World or choose one of seven bundled regions in Japan for offline play.

[**Download Windows Setup**](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe) · [All releases and checksums](https://github.com/ayn2023-jpg/apex-motorworld/releases) · [Project website](https://ayn2023-jpg.github.io/apex-motorworld/) · [Report an issue](https://github.com/ayn2023-jpg/apex-motorworld/issues)

**Returning players** can open **Settings → Windows updates → Update and restart**. Your driver profile carries over.

**Lighting update** · Try a night drive in Miami for warm pools of streetlight, or head to the waterfront for wave reflections. Use Balanced graphics and adaptive resolution as a starting point.

![GT 1:1 World launcher](site/screenshots/gt11-world-launcher.png)

## Install and play

1. Download **Grand.Touring.Setup.exe** from a `grand-touring-v*` release. Run Setup, then launch **GT 1-1** from the Start menu.
2. Choose **Drive → World** to browse destinations across the United States and abroad. World streams public map data over the internet. Choose **Japan** for bundled regions and **Garage** to select a vehicle.
3. Use **WASD** to drive, **Space** for the handbrake, **C** to change camera, **R** to reset, and **Esc** to return to the menu. In aircraft, use **W/S** for throttle, the arrow keys for pitch and roll, **G** for gear, and **F/V** for flaps.

[Full-detail Model X in the Garage](site/screenshots/gt11-garage.png)

## Updates

Open **Settings → Windows updates** to check the installed and available versions. **Update and restart** downloads Setup, verifies its size and SHA-256 digest, and reopens the game after installation. Settings and cached map data live outside the installation directory.

If an older build downloads an update but fails to start Setup, close the game and run the [latest Windows installer](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe). Setup reuses the existing installation folder.

The [Windows installer branch](https://github.com/ayn2023-jpg/apex-motorworld/tree/windows-installer) publishes the installed builds. Changes from Codex, Gemini, or another contributor reach the updater when they are included in a successful release on that branch. **main** continues to contain the newer engine and portable development build. Its preview artifacts are available in [Actions](https://github.com/ayn2023-jpg/apex-motorworld/actions).

## Build and contribute

- **Installed Windows build:** check out `windows-installer` and follow the [browser installer build guide](https://github.com/ayn2023-jpg/apex-motorworld/tree/windows-installer#build-windows-setup). Setup is written to `build/browser-setup/Grand.Touring.Setup.exe`.
- **Newer engine preview:** check out `main` and run `./tools/build-native.ps1` on Windows. Its native code includes the newer terrain, physics, and rendering work.
- **Bug reports:** include the game version, Windows version, GPU, and the steps that reproduce the issue. For installer failures, the installed build writes `installer-update.log` under `%LOCALAPPDATA%\GT 101`.

[License](LICENSE) · [Credits and notices](NOTICE)
