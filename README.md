# GT 1:1

[Download GT 1:1 for Windows x64](https://github.com/ayn2023-jpg/apex-motorworld/releases/download/gt1-1-v1.0.0/GT.1-1.exe) · [Native controls and build instructions](docs/GT11-NATIVE.md)

The native Windows preview opens directly into the World and includes all 17 cars and 10 aircraft profiles.

## GT1:1 editions

Launch **Miami**, **Minneapolis**, or **NYC** from Drive to play the static Browser Demo. The city packs and airport starts ship with the website. The in-game selector changes cities or moves to a city's airport. The perimeter gives a turnaround warning.

Install the Python requirements and run `python world_server.py` to launch the Full US App. Open `http://127.0.0.1:8000/` and select **Launch Full US App**. [Server setup, data sources, and Pro configuration](docs/GT11.md)

## Multiplayer rooms

Run `npm start` and open the displayed URL. In **Settings → Multiplayer**,
enable multiplayer and select **Create room**. Other players using the same
server can enter its eight-character code and select **Join room**. Start
driving in the same region to see nearby room vehicles. Enable **Room chat**
separately and press **/** while driving to open it. Messages appear as
unfiltered plain text within the room.

For a LAN, run the server with `APEX_HOST=0.0.0.0` and share its LAN address
with the other players. For the hosted GitHub Pages game, run this Node server
behind an HTTPS endpoint, set `APEX_ROOM_ORIGIN=https://ayn2023-jpg.github.io`
on the server, and enter the HTTPS address under **Room server** in the game.
Room membership and recent chat are held in memory for the life of the room.

A desktop and browser driving, flight, and boating simulator by **Narayan Yadav and contributors**.

[Play in your browser](https://ayn2023-jpg.github.io/apex-motorworld/) · [Download the desktop app](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest) · [View contributors](https://github.com/ayn2023-jpg/apex-motorworld/graphs/contributors)

[Downloads](#desktop-downloads) · [Map atlas](#map-atlas) · [Controls](#playing) · [Project guide for contributors and Google AI Studio](docs/PROJECT_GUIDE.md)

## Desktop downloads

The current release contains the Windows installer, the complete tracked project, and a smaller code and documentation archive for review. The complete source ZIP includes the website, Electron launcher, bundled game assets, and build workflows. [Source ZIP](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Apex-Motorworld-Source.zip) · [Code and docs ZIP](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/Apex-Motorworld-Code-and-Docs.zip) · [Checksums](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/SHA256SUMS.txt)

| Platform | Download | How to open |
|---|---|---|
| Windows x64 | [Setup.exe](https://github.com/ayn2023-jpg/apex-motorworld/releases/latest/download/ApexMotorworld-Setup.exe) | Run the installer and launch Apex Motorworld from Start. |
| Mac with Apple silicon | [.app ZIP](https://github.com/ayn2023-jpg/apex-motorworld/releases/download/v1.4.2/Apex-Motorworld-macOS-arm64.zip) | Unzip, then move Apex Motorworld.app to Applications. |
| Intel Mac | [.app ZIP](https://github.com/ayn2023-jpg/apex-motorworld/releases/download/v1.4.2/Apex-Motorworld-macOS-x64.zip) | Unzip, then move Apex Motorworld.app to Applications. |
| Linux x64, Debian and Ubuntu | [.deb installer](https://github.com/ayn2023-jpg/apex-motorworld/releases/download/v1.4.2/Apex-Motorworld-Linux-x64.deb) | Open with your package installer or run `sudo apt install ./Apex-Motorworld-Linux-x64.deb` in the download folder. |
| Linux x64, portable | [AppImage](https://github.com/ayn2023-jpg/apex-motorworld/releases/download/v1.4.2/Apex-Motorworld-Linux-x64.AppImage) | Mark it executable in file properties and open it, or run `chmod +x Apex-Motorworld-Linux-x64.AppImage` followed by `./Apex-Motorworld-Linux-x64.AppImage`. |

The downloads and browser game are public and require no GitHub account. The desktop builds bundle the game files, require WebGL 2, and can play offline. They use their own local profile for settings, imported tracks, and mods. Windows and macOS may show a publisher warning because the builds lack a trusted publisher signature.

Use the [browser version](https://ayn2023-jpg.github.io/apex-motorworld/) if your platform has no installer or you prefer to play without installing anything. Each desktop release includes SHA-256 checksums. For a launch problem, [open a GitHub issue](https://github.com/ayn2023-jpg/apex-motorworld/issues) with your operating system, CPU architecture, and the exact error.

The browser game and Windows app share one launcher with searchable Garage, separate Display, Driving, Audio and Content settings, and staged loading with a lower-graphics retry. All editions offer frame rate targets, adaptive resolution, and standard controller support. [Platform compatibility and Xbox browser play](docs/platforms.md)

## World

Select **World** in Drive to explore the detailed New York City survey and the worldwide atlas. Start in a New York district or choose a destination from the launcher or atlas. Outside the bundled NYC coverage, the game streams aerial imagery, elevation, roads, buildings, and water. An internet connection is required for uncached live tiles. Select **Japan** for seven bundled regions.

Press **M** to open the live atlas. Drag to pan, scroll to zoom, then click a point and choose **Travel here** or **Set waypoint**. The location menu includes JFK, LaGuardia, LAX and boat garages. Regional coverage, imagery dates and building heights vary by source. If a layer fails, other layers continue loading. Road guidance uses the currently streamed road network.

**F10**, **Settings → Display → 10x Photoreal**, or the **/gfx 10x** command toggles the optional cinematic renderer. It adds half-resolution clouds and reflections, exposure adaptation, car-paint reflections and wet-road shading. Performance depends on GPU, drivers, connectivity and scene density.

Updates to main publish the browser game and a Windows x64 installer from the same game files. Reopen or refresh the site to play an update. Windows downloads include **ApexMotorworld-Setup.exe** and a SHA-256 checksum. Mac and Linux downloads above are from v1.4.2. [GitHub Releases](https://github.com/ayn2023-jpg/apex-motorworld/releases)

## Map atlas

| Region | Explore | Data and in-game details |
|---|---|---|
| World · New York City | Manhattan, Brooklyn, Queens, the Bronx, and Staten Island | NYC building surveys and street centerlines, USGS elevation, harbor shorelines, bridges, and a section of the elevated 7 line in Queens. |
| New York airports | JFK and LaGuardia | Runways, taxiways, terminals, simulated gate traffic, and player autoland. |
| New York waterways | Hudson River, East River, Jamaica Bay | Three launch points and garages for runabouts, yachts, and larger vessels. |
| Japan · Hokkaidō | Sapporo, Muroran, Sarabetsu | Project PLATEAU surveys span an urban grid, a port city, and rural roads. |
| Japan · Aomori | Mutsu and Ajigasawa | Two northern Honshū maps with city and coastal routes. |
| Japan · Iwate | Morioka and Miyako | Inland city blocks and Pacific coastal terrain. |

The atlas reflects the game world. Terrain, shorelines, and road clearances include gameplay adjustments. See [map and asset credits](dist/assets/credits.txt) for source datasets and acknowledgments.

## Playing

- **W / S** accelerate and brake, **A / D** steer, and **C** cycles cameras.
- **M** opens the city map. Set a waypoint, close the map, and hold **N** for three seconds for route autopilot. Tap **N** while moving for lane cruise.
- At JFK or LaGuardia, stop and press **G** to board. In flight, **I** arms autoland at the selected airport.
- For boats, select a marina pin and choose **Launch boat here**. Press **T** near a marina to open the boat garage.
- **Y** opens infotainment. Import your own tracks with **Add music**. Garage settings include tire compounds and vehicle customization.

## Edit and contribute

Use **Fork** on GitHub, clone your fork, and create a branch. With Node.js 22 or newer, run `node tools/serve.mjs` and open `http://127.0.0.1:4138`. Submit a pull request with what changed and how you checked it.

- `dist/` contains the playable web build and bundled runtime assets.
- `desktop/main.cjs` runs the game in Electron, and `desktop/build.json` configures the installer and app bundles.
- GitHub Pages publishes `dist/` from `main`. Windows builds from the same commit. The multi-platform workflow can be run manually on a version tag.
- The in-game **Full-quality vehicle pack** option can load higher-detail models from your local asset folder.

## License and ownership

**Copyright © 2026 Narayan Yadav and contributors.** The original source code is licensed under the [Apache License 2.0](LICENSE), which allows editing and redistribution under its terms. Keep the license, attribution, and applicable notices when redistributing.

Project branding, uploaded models and textures, and third-party data and assets retain their separate rights and terms. See [NOTICE](NOTICE) and the [asset credits](dist/assets/credits.txt). The repository's [contributors page](https://github.com/ayn2023-jpg/apex-motorworld/graphs/contributors) lists publicly recorded contributions.
