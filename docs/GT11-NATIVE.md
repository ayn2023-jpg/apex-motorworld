# GT 1:1 on Windows

Download the Windows x64 executable from the GitHub release. Launch it from any directory. The game brings its graphics runtime, original vehicle assets, and initial Minneapolis, Miami, and New York map data. Other supported locations stream elevation and vector tiles to `%LOCALAPPDATA%\GT 1-1\city_cache`. The log is in the same application directory.

**Drive** uses W/S for throttle and brake, A/D for steering, Space for handbrake, and H for park. **Fly** uses W/S to set throttle, the arrows for pitch and bank, A/D for rudder, Space for the brakes, G for gear, and F/V for flaps. L toggles autoland. C changes the camera and R resets. Tab hides the HUD.

You can join a regional lobby or share an alphanumeric room code. These rooms use a public MQTT broker, including code rooms. Joining shares your in-game coordinates and vehicle state. The lobby does not send data before you join.

## Build from the source

From a PowerShell terminal with Python 3.11 or newer on Windows x64:

```powershell
./tools/build-native.ps1
```

The script installs the package requirements and writes `dist/GT 1-1.exe` and its SHA-256 checksum. Run `python main.py` for source development after installing `requirements-native.txt`. The embedded JavaScript VM loads the original driving and flight modules without a browser. The offline asset converter preserves the imported compressed models in a format the native loader can read.

On a Windows system with a desktop and graphics driver, run the following to exercise rendering and vehicle motion:

```powershell
Start-Process -FilePath "dist/GT 1-1.exe" -ArgumentList "--smoke-test","--vehicle","car" -Wait
Start-Process -FilePath "dist/GT 1-1.exe" -ArgumentList "--smoke-test","--vehicle","plane" -Wait
```

## Preview coverage

The preview has direct native GPU rendering, 120 Hz vehicle simulation with triangle-based ground contacts, the full original 17-car and 10-aircraft catalog, geographic terrain, modeled buildings and crossings, runway starts, traffic, native engine audio, and MQTT lobbies. Some preset tiles are bundled, and streamed areas depend on mapping coverage. Available airports use public runway endpoints and elevations. Some vehicles still need cockpit, livery, and animation work to match the web edition. The current water, sky, and post-processing use simpler techniques than the proposed FFT ocean, volumetric clouds, temporal rendering, and global illumination.

The older browser edition stays available on GitHub Pages while the native port gains feature parity. The Windows executable has no web application, Three.js, or Electron runtime.

## Checkout deployment

Pass `GT_NATIVE_CHECKOUT_API` to the native process to enable checkout against a configured `world_server.py` deployment. Configure the Stripe secret and entitlement key on the server only. The native process uses the system browser for Stripe-hosted payment and verifies successful sessions with the server. It binds the return listener to loopback. The preview's display options expose UHD output and a higher frame-rate limit. Achieved frame rates depend on the GPU, scene, and display. Do not enable live transactions before verifying the configured checkout flow in Stripe test mode.
