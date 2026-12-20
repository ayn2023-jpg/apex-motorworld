# Apex Motorworld GT 1:1

[Download Windows installer](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe) · [Release notes and SHA-256](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest)

The Windows installer opens the original Apex Motorworld browser launcher as a desktop app. Under **Drive**, choose **Miami**, **Minneapolis**, or **NYC** in the GT 1:1 section to drive on a bundled demo map. The launcher also includes the original World and Japan session choices.

- **Garage** includes the van, Bentley Mulliner, Lotus 77, Mercedes-Benz EQS, Mercedes-AMG GT, Ford Mustang, Nissan Titan, Tesla Model X, and Toyota Supra.
- **Settings → Windows updates** checks the installed version against GitHub and can install and restart when a newer release is available.

Press **WASD** to drive, **Esc** to pause, **C** to change cameras, and **R** to reset.

## Build Windows Setup

Use the Electron 43.1.1 Windows x64 archive and Inno Setup 6. Run:

```powershell
./tools/build-browser-windows.ps1 -ElectronZip C:/path/to/electron-v43.1.1-win32-x64.zip
```

The output is `build/browser-setup/Grand.Touring.Setup.exe`. The same build command with `-TestInstaller` uses an isolated Windows installer identity. Run the installed executable with `--smoke-test` to verify the launcher, the city packs, and all nine imported rigs.

The source model converter runs in Blender background mode. Pass the source folders’ parent, a vehicle ID from `tools/import-browser-cars.py`, and `--output dist/assets/cars` after Blender’s `--` separator. [Asset credits](dist/assets/credits.txt)
