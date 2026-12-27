# GT 1:1

[Download Windows installer](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe) · [Release notes and SHA-256](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest)

GT 1:1 is an open-world driving and flight app. Under **Drive**, choose **World**, pick a destination and select **Start driving**. The app streams streets, buildings, terrain and imagery from public map providers, so you can drive throughout the United States and visit international locations without running a server. Live areas need internet access. New York City includes a bundled survey, and **Japan** keeps the seven bundled regions.

- **Garage** includes the van, Bentley Mulliner, Lotus 77, Mercedes-Benz EQS, Mercedes-AMG GT, Ford Mustang, Nissan Titan, Tesla Model X, and Toyota Supra.
- **Settings → Windows updates** checks the installed version against GitHub and can install and restart when a newer release is available.

### Hudson · 1.10.5

[Install GT 1:1 on Windows](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Grand.Touring.Setup.exe) and open **GT 1-1** from Start. If a previous update kept looping, close the game and run Setup once. Use the same install folder to keep your settings. A downloaded preview ZIP can stay closed.

Hudson continues the original 1.9.32 game. The installer bundles the desktop runtime, nine full-detail imported cars, NYC survey and seven Japanese regions. A single indexed archive serves the original 12,364 survey tiles. The separate native preview is excluded.

| Action | Control |
| --- | --- |
| Change camera or look up at the skyline | C or hold U |
| Plan a drive | M to open the map |
| Enter or leave your stopped car | Enter |
| Walk, run or look around | WASD, Shift or mouse movement |
| Jump or reload on foot | Space or F |
| Switch between Trevor and Mason | I while on foot |
| Pick up or return a small counter or table item | G while on foot |
| Enter a marked NYC building or take stairs | Walk through the doors or up the steps |
| Ride a mall escalator | Approach the end closest to the entrance and step onto the belt |
| Call the lift and select a floor | E, walk inside, type the number and press Enter |
| Use a seat or light | E nearby |
| Select a weapon | Hold Tab and move the mouse, or scroll |
| Aim and fire | Hold right mouse and click left mouse |
| Unlock the minigun | M, select a range shop, exit your car, then press E |
| Return to your car | R |

The 150 interior layouts are generated for suitable street-facing NYC entrances. Some walls have no safe doorway. The interiors are fictional. See [Hudson release notes](docs/driving-update.md) for coverage and checks.

### What changed in 1.9

[Read the driving update](docs/driving-update.md) for changes to lane keeping, overtaking, braking, terrain contact, map guidance and vehicle interiors. To update an existing installation, choose **Settings → Windows updates**. Setup keeps your driver profile.

#### Reproduce the driving checks

From the repository root with Node.js 24, run `node tools/check-driving.mjs` for traffic, turning, braking, suspension and frame timing. Run `node tools/check-download.cjs` for interrupted downloads and checksum rejection. Both tests run locally.

With Playwright and Chromium installed, run `node tools/check-world.mjs`. It starts a temporary loopback server, loads the fleet, checks wheel motion and drives bridge approaches in the bundled Minneapolis, Miami and New York map data. Set `GT_CHROME` to the executable path to use a local Chrome installation.

### What changed in 1.7

- **Updates** is available in the launcher sidebar. The game also checks periodically while the menu is open.
- Settings expose lighting palette, dynamic shadows, vegetation density, chase-camera distance, and steering response. Clear Blue gives streamed scenes a brighter blue daytime sky.
- The axle frame follows road heading independently of body pitch and roll. Tire height changes are damped. Streamed roads use mapped lane counts and widths when available, with surface-specific grip for gravel and cobbles.
- Regional lobbies are separated into US East, US Midwest, and US West. **Find regional lobby** joins a public room on a configured room server. Private room codes remain available.
- The World uses a [CC0 tree model by Quaternius](https://poly.pizza/m/t9KbsfYdXz) for nearby trees, and lighter instanced geometry for distant trees.

### What changed in 1.8

- Search settings by name, and use the Garage paint swatches, studio lighting, and auto-rotate control to evaluate finishes. Instrument Sans and Bricolage Grotesque are bundled under the SIL Open Font License.
- The Model X has outward-opening front doors and articulated rear falcon-wing doors in the Garage. Window glass and trim move with their panels. On imported vehicles with separate brake geometry, the rotors spin with the wheels and the calipers stay on the uprights.
- The Windows updater can pause and resume Setup downloads. It verifies size and SHA-256 after download, and falls back to a full transfer if the download server does not accept a range request.

### Hosting multiplayer

Regional lobby selection is implemented by the room service in `tools/serve.mjs`. Deploy it behind HTTPS, set `APEX_ROOM_ORIGIN=apex://game`, and enter the endpoint in **Settings → Multiplayer**. A distinct service instance in each region is needed for geographically separate hosting. A single endpoint can also serve all three queues. The public map works independently of this service.

### What changed in 1.6

- Drive and World now lead directly to the open map. The separate demo and server-launch cards are gone.
- The full-detail nine-car fleet uses raw GLB data. The build splits large meshes into files GitHub can store and joins them in memory at load time. Setup stores those vehicle parts uncompressed.
- The wheel hubs preserve their original transforms. The Model X side glass and trim are aligned with the door skins. The Lotus 77 still uses base materials where source textures were missing.
- Bridge ramps blend into the road profile, with shared height sampling for driving and render geometry. Off-camera traffic skips rendering while road behavior and collisions stay active.

Press **WASD** to drive, **Esc** to pause, **C** to change cameras, and **R** to reset.

## Build Windows Setup

Use the Electron 43.1.1 Windows x64 archive and Inno Setup 6. Run:

```powershell
./tools/build-browser-windows.ps1 -ElectronZip C:/path/to/electron-v43.1.1-win32-x64.zip
```

The output is `build/browser-setup/Grand.Touring.Setup.exe`. The same build command with `-TestInstaller` uses an isolated Windows installer identity. Run the installed executable with `--smoke-test` to verify the launcher, World destinations, and all nine imported rigs.

The source model converter runs in Blender background mode. Pass the source folders’ parent, a vehicle ID from `tools/import-browser-cars.py`, and `--output dist/assets/cars` after Blender’s `--` separator. [Asset credits](dist/assets/credits.txt)
