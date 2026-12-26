# GT 1:1 • Native Windows preview

Download **Grand-Touring-Windows-DX11-DX12** from the release below. Extract the entire ZIP, then open **GrandTouring.exe**. The two GT-D3D executables are the rendering engines. Leave the DLLs, Scripts and assets folders beside them.

## Harbor • 1.9.39

Extract the full ZIP and run GrandTouring.exe once. Older launchers cannot bootstrap this updater. Harbor checks GitHub at launch and installs newer numbered native previews side by side under LocalAppData/GrandTouringNative. A SHA-256 check and a startup confirmation precede activation. Keep the original launcher shortcut. Profiles stay outside version folders. Downloads are full ZIP files.

On foot outdoors in NYC, J punches and K kicks. Blood effects default to off in Settings. This is experimental melee with brief reactions. No dismemberment, firearms or cinematic combat system. Coastal highlights and distant window shimmer have been reduced.

## Hudson • 1.9.37

Open GrandTouring.exe for the updated launcher and game window icon. Select Midtown, stop, press F and approach a sliding door. In multi-level rooms, walk through the rear side passages for stairs. A completed flight loads the next landing. E operates the elevator in buildings with three or more levels. Page Up and Page Down cycle room designs. Home resets the preview.

Hudson adds kitchen counters, dishes, food, seating, storage and decorated firehouse bays. The library contains 554 models including 440 new props. Rooms select subsets. Door placement estimates street access from survey triangles. Firehouses use proximity to NYC FDNY points, so some are missed or placed on a neighboring facade. These interiors are procedural approximations.

Additional CC0 models by Quaternius (Furniture and Ultimate Furniture), Kay Lousberg (KayKit Furniture Bits and Restaurant Bits) and Kenney (Food Kit), via https://github.com/Papyszoo/CC0-Public-Domain-Models. FDNY locations courtesy of NYC Open Data https://data.cityofnewyork.us/d/hc8x-tcnd.

## NYC Interiors • 1.9.36

In Midtown, stop and press F. Walk through a sliding glass entrance. Use Page Up and Page Down inside to tour all 150 furniture plans. Home restores the building's assigned interior. The top floors of buildings with at least six levels have penthouses with large TVs. Use E near seats, the wall switch, the elevator or a supported appliance. Use the left and right arrows to look around.

The rooms use a common compact shell. Props and decor vary by plan. The TV shows a generated skyline. Furniture meshes adapted from Kenney Furniture Kit (CC0), https://kenney.nl/assets/furniture-kit via https://github.com/laanlabs/openPlan3D/tree/main/static/models. See https://github.com/laanlabs/openPlan3D/blob/main/docs/furniture-provenance.json for source checksums.

## NYC street life • 1.9.35

Stop on a clear road in Midtown. Press **F** or **X** to step out. Walk back near either front door and press again to board. A blocked exit or speed above 5 mph prevents entry or exit. The camera and arm follow estimated sockets. The Model X has named front door parts for hinge animation. Other vehicles retain fixed panels. Aircraft use G as before.

This experimental update adds local sidewalk walkers, some lobby attendants, predictive pedestrian braking and rear light indicators. Crowd movement uses terrain cells and separation steering. It does not implement full ORCA, crossing schedules, carjacking, ragdolls or full-body IK. The existing road graph still drives traffic.

## NYC street preview

Select World and Midtown. Stop the car and press **X** to walk. Move with WASD, turn with the arrow keys, hold Shift to run. Return within six meters of the car and press X to drive. Approach a sliding glass entrance on foot. Use E by the bench or the rear lift, Up/Down to select a floor, E to confirm.

The offline survey uses ambientCG Bricks074 and Asphalt031 2K JPG maps (CC0), procedural parallax windows and cycling sunlight. Only qualifying street-facing wall pairs get cut. Experimental first-person rooms can overlap neighboring geometry. The lift changes floors without a modeled cab. This build has no citywide OSM business import, full-body character or IK. No measured FPS guarantee.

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
