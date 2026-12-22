# GT 1:1 • Native Windows preview

Download **Grand-Touring-Windows-DX11-DX12** from the Actions run. Extract the entire ZIP, then open **GrandTouring.exe**. The two GT-D3D executables are the rendering engines. Leave the DLLs, Scripts and assets folders beside them.

## Start driving

1. In Settings choose DirectX 11 or DirectX 12. The selection applies on the next launch. Use DirectX 11 if you encounter driver problems.
2. In Garage choose a vehicle, then Select. Drive lets you choose a destination in World, Japan or Circuits.
3. Choose Start Driving. Large city surveys and models may take a while to load. Press Esc to return to the launcher.

World includes three offline New York starts. Additional cities stream OpenFreeMap / OpenStreetMap data and AWS Terrarium elevation tiles over the internet. Seven Japan regions and all three circuits are bundled. Settings are separate from the previous installed edition.

| Keys | Action |
| --- | --- |
| WASD or arrows | Drive |
| Space / P | Handbrake / park |
| C / R | Camera / reset |
| N / T | Next car / next circuit |
| G | Switch between driving and flight in World or Japan |
| W/S, arrows, A/D | Aircraft throttle, pitch and roll, rudder |
| L, F/V | Landing gear, extend or retract flaps |
| F5 | Reload the selected session |

## Preview scope

The launcher uses Windows Forms. The game uses Babylon Native with the selected Direct3D backend. The original JavaScript simulation, map decoders, traffic rules and flight dynamics are shared. Three.js provides CPU geometry and math. There is no Electron or WebGL renderer in this package.

This preview uses simplified city surfaces, lighting and building materials. The garage uses a fleet selector. Flight uses the classic widebody and begins airborne. The full aircraft selector, previous cockpit, audio, interactive map, weather effects, multiplayer and installed updater are not included. The original installation is independent.

The Windows workflow builds both renderers from the pinned Babylon Native Win32 host, validates the data and bundles one shared asset library. The simulation checks do not measure frame rate or certify graphics driver compatibility.

Map data © OpenStreetMap contributors (https://www.openstreetmap.org/copyright), OpenFreeMap (https://openfreemap.org/), AWS Open Data terrain tiles. See NOTICE and assets/credits.txt for additional credits.
