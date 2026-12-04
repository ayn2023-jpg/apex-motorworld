# Apex Motorworld

A WebGL driving, flight and boating game with an NYC open world and seven Japan maps. The source and runtime assets are included in this archive.

## Run locally

Install Node.js 22 or newer. From the extracted folder run `node tools/serve.mjs`, then open `http://127.0.0.1:4138`. No package install, API key, or internet connection is required for the bundled game. Set the `APEX_PORT` environment variable if the port is busy.

For a desktop wrapper, serve `dist/` from a local HTTP origin or an app protocol that supports fetch, ES modules, and IndexedDB. Load its root page in the wrapper. Keep the same origin across updates so settings, mods, and imported radio music remain available. The user’s music is saved in the browser or desktop app profile. Import it using **Add music**.

## NYC boats

1. Start a New York drive and open the map with **M**.
2. Select an anchor pin at the Hudson River, East River, or Jamaica Bay boat garage, then choose **Launch boat here**.
3. Use **W** for throttle, **S** for reverse, **A/D** to steer, **Space** to slow, **P** to anchor at low speed, and **C** to switch cameras.
4. Stop near a marina and press **T** to switch boats or change hull paint. **Return to car** restores the previous car position.

## Lane cruise and autoland

Set the target speed in Console → Vehicle. Press **N** while moving to engage lane cruise. The maximum setting is 120 mph. Traffic, road geometry and red lights can lower the actual speed. Brake, use the handbrake, or press **N** to cancel. Set a waypoint on the city map, then hold **N** for three seconds to follow it. Route autopilot targets 40 mph on city streets, 60 mph on connecting roads, and 70 mph on highways. It brakes for bends, traffic, red lights, and the destination.

After takeoff, choose JFK or LaGuardia under Landing airport and press **I** or select **Autoland**. The aircraft lines up, descends, flares and brakes on the runway. Moving the flight controls cancels autoland.

## GitHub

Extract the archive, initialize a repository in the extracted folder, commit the files, and push them to your GitHub repository. Preserve the directory structure. The hosted build uses compact assets. The full desktop ZIP also includes "asset-pack/assets/imported/" with the higher-detail vehicle models. The local server uses this folder automatically, or you can set "APEX_ASSET_PACK" to another pack directory. Assets stream individually with byte-range support. A 2 GiB collection can be served from disk without loading it all at startup. In the hosted game, Settings → Full-quality vehicle pack lets you select the extracted asset-pack folder for the current tab. Your files stay local.

See [asset credits](dist/assets/credits.txt) for original data and model sources.
