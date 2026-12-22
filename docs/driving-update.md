## GT 1:1 | Cinematic water

Press **F10** to toggle cinematic effects. This adds GPU FFT wave detail, nearby scenery reflections, soft bloom and luminance sharpening. The reflection uses the vehicle's local environment capture, so its perspective is approximate. Turn effects off for lower GPU load.

The shaders run inside the game. No ReShade installation is required. Ocean references include [Jerry Tessendorf's course notes](https://people.computing.clemson.edu/~jtessen/reports/papers_files/coursenotes2004.pdf) and [Rastertek's DirectX 11 water tutorial](https://www.rastertek.com/dx11win10tut31.html).

### Included from the previous update

- Warmer sunlight and cooler sky light bring out paint, pavement and building detail. Nearby streetlamps brighten at dusk and the closest traffic signal casts light in its current color.
- Live World now samples clouds through a layer of moving air. Waves reflect the sky and sun, with water color changing by depth and viewing angle. Reflections do not include surrounding scenery.
- The renderer skips hidden scenery and groups compatible draws. Street lighting is limited to three nearby lamps and one signal to keep the cost predictable.

- **Settings → Graphics API** lets you switch between DirectX 11 and DirectX 12 (11On12) on Windows. Restart the app to apply a change. The label reports the active driver. DirectX 11 remains the default.
- **Graphics quality → Performance** reduces distant scenery detail, uses lighter shadows and disables multisample antialiasing during driving. It keeps the original car meshes and driving physics. Choose Balanced, High or Ultra to restore the previous rendering options.
- Ground layers use local coordinates to reduce overlap. Sloped roads follow terrain folds more closely.

For a 60 FPS target, try Performance with 720p, Compact view distance, adaptive resolution on and a frame rate target of 60. Actual frame rates depend on your GPU, vehicle and location. DirectX 12 uses the Windows D3D11On12 compatibility layer and may be slower on some systems.

Open **Settings → Windows updates** to install over your current version. Your driver profile carries over.
