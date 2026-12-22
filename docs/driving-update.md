## GT 1:1 | Dusk and daylight

- Warmer sunlight and cooler sky light bring out paint, pavement and building detail. Nearby streetlamps brighten at dusk and the closest traffic signal casts light in its current color.
- Live World now samples clouds through a layer of moving air. Waves reflect the sky and sun, with water color changing by depth and viewing angle. Reflections do not include surrounding scenery.
- The renderer skips hidden scenery and groups compatible draws. Street lighting is limited to three nearby lamps and one signal to keep the cost predictable.

- **Settings → Graphics API** lets you switch between DirectX 11 and DirectX 12 (11On12) on Windows. Restart the app to apply a change. The label reports the active driver. DirectX 11 remains the default.
- **Graphics quality → Performance** reduces distant scenery detail, uses lighter shadows and disables multisample antialiasing during driving. It keeps the original car meshes and driving physics. Choose Balanced, High or Ultra to restore the previous rendering options.
- Ground layers use local coordinates to reduce overlap. Sloped roads follow terrain folds more closely.

For a 60 FPS target, try Performance with 720p, Compact view distance, adaptive resolution on and a frame rate target of 60. Actual frame rates depend on your GPU, vehicle and location. DirectX 12 uses the Windows D3D11On12 compatibility layer and may be slower on some systems.

Open **Settings → Windows updates** to install over your current version. Your driver profile carries over.
