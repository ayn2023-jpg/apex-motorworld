# Apex Motorworld project guide

This is the source repository for the browser and Windows versions of Apex Motorworld. Open [README.md](../README.md) for gameplay controls and downloads. The `Code-and-Docs` release archive contains the authored code and documentation for code review. Use the complete repository or the full source ZIP to run the game locally with its assets.

## Run the game locally

1. Clone or extract the complete project. Use Node.js 22 or newer.
2. Run `npm start` from the root. Open `http://127.0.0.1:4138/` in a browser with WebGL 2.
3. Open Drive, select **United States**, choose a starting district, then select **Start driving**. Press **M** for the atlas.

There is no dependency installation or frontend transpilation step. The browser loads ECMAScript modules directly from `dist/`. GitHub Pages serves that directory at `/apex-motorworld/`. The Electron entry point serves the same resources under `apex://game/`. Use relative asset URLs in HTML, CSS, and JavaScript so both layouts work. The deployment workflows stamp module URLs with the Git commit.

## Where to make changes

| Area | Entry points | Expectations |
| --- | --- | --- |
| Launcher and session state | [index.html](../dist/index.html), [launcher.js](../dist/launcher.js), [launcher.css](../dist/launcher.css), [app.js](../dist/app.js) | Keep DOM IDs used by the engine. Start, cancel, retry, and reopen a session. Check keyboard, controller, and narrow screens. |
| Simulation | [sim.js](../dist/sim.js), [physics.js](../dist/physics.js), [controller.js](../dist/controller.js) | Physics, camera, inputs, and simulation state are shared across worlds. Course data supplies surface, terrain height, spawn, and scene data. |
| United States atlas | [live-atlas.js](../dist/live-atlas.js), [worldStreamer.js](../dist/worldStreamer.js), [world-sources.js](../dist/world-sources.js) | The atlas uses latitude and longitude. Simulation uses local metres on X/Z. A destination can use either the bundled New York survey or the streamed US scene. |
| New York survey | [manhattan.js](../dist/manhattan.js), [survey-buildings.js](../dist/survey-buildings.js), [nyc-road-surface.js](../dist/nyc-road-surface.js), [terrain-grade.js](../dist/terrain-grade.js) | Survey assets are in [dist/assets/manhattan/](../dist/assets/manhattan/). Buildings, terrain, and collision data share coordinates. Test street level and the aerial skyline. |
| Streamed US rendering | [world-vector.js](../dist/world-vector.js), [world-ground.js](../dist/world-ground.js), [us-architecture.js](../dist/us-architecture.js), [proximityRealism.js](../dist/proximityRealism.js) | Tiles arrive asynchronously. Check partial data, tile edges, and resource disposal on travel. Landmark shapes and facade types depend on the source coverage. |
| Traffic and routing | [traffic.js](../dist/traffic.js), [road-navigation.js](../dist/road-navigation.js), [urban.js](../dist/urban.js) | Check lane changes, long-vehicle clearance, intersections, stopping distance, and police interactions at highway and local speeds. |
| Airports and aircraft | [airports.js](../dist/airports.js), [flight.js](../dist/flight.js), [autoland.js](../dist/autoland.js), [fleet.js](../dist/fleet.js) | Keep gates, taxi routes and runway traffic aligned. Verify approach and ground movement at JFK and LaGuardia. |
| Water, vehicles, and cabin | [boats.js](../dist/boats.js), [cars.js](../dist/cars.js), [vehicle-cockpits.js](../dist/vehicle-cockpits.js), [infotainment.js](../dist/infotainment.js) | Browser-local music and mods use separate data stores. Reuse shared vehicle inputs and camera behavior. |
| Japan | [sapporo.js](../dist/sapporo.js), region datasets under [dist/assets/](../dist/assets/) | This remains a separate launch option. Keep US-specific changes scoped to the US course. |

## A focused test pass

- Start United States in Midtown. At a low graphics preset and again at a higher one, verify that roads, nearby buildings, and landmarks remain visible as tiles load.
- Open the atlas, travel to another US city, then travel back to New York. Check that the car appears near its destination and that the map, minimap, and route guidance use the active region.
- Start at both JFK and LaGuardia. Check gate positions and ground lighting, enter an aircraft, and test the approach controls.
- Follow traffic at a signal and on a highway. Check the lead gap, braking, and lane-change clearance. Repeat with a bus or truck nearby.
- Cancel or exit to the launcher, then start Japan. Verify that its district, regional map, and save settings work. Existing players may have retired map IDs in local storage.

For a change from Google AI Studio, use a branch and record the reproduction, affected modules, and verification in a pull request. Keep map-source attribution in [asset credits](../dist/assets/credits.txt). Import whichever files are relevant to the change first. Large models, map tile binaries, audio, and installer archives are rarely useful as code-review context. The full checkout is needed for a graphics or gameplay test.
