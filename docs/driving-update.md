## GT 1:1 Hudson · 1.10.3

[Download Windows Setup](https://github.com/ayn2023-jpg/apex-motorworld/releases/download/grand-touring-v1.10.3/Grand.Touring.Setup.exe) or open **Settings → Windows updates** in your installed game.

**Six new drivers** join the original ten. Press **Enter** when stopped, then **I** to cycle through Freya, Beau, Belle, Miles, Juno, Golden Warrior and the original lineup. The game remembers your last driver. The new rigs have speed-dependent strides, breathing, blinking, reach gestures and secondary hair motion. Full-resolution models load on demand, so switching drivers for the first time can take a moment.

**Try a furnished NYC room.** Look for the pickup prompt beside a small prop on a counter or side table. Press **G** to carry it and **G** again to return it. Leaving the room, changing driver or sitting returns it automatically. Use **E** for marked doors and fixtures. Entering the car now has a boarding transition. The Model X has moving front door hinges. Vehicles with fixed body panels use the boarding motion alone.

Open the map with **M** and choose a **Range Shop** for fast travel. Step out of the car with **Enter**, then press **E** to equip. Scroll to switch gear, hold right mouse to aim, and press left mouse for a practice pulse. The three fictional blasters have distinct models and sounds.

Choose **Auto · Adaptive graphics** in Settings before starting a drive. Auto adjusts resolution, scenery distance, vegetation and shadows.

Download **Grand.Touring.Setup.exe** under Assets. Close any running game and open Setup once. Launch **GT 1-1** from Start. There is no preview ZIP to extract or DirectX launcher to choose.

Hudson continues the 1.9.32 desktop game on Electron and Three.js. It keeps World, Japan, the surveyed NYC map, cockpit views, flight, your music controls and the original Garage. The experimental standalone launcher is excluded.

- **Explore** by pressing Enter while stopped, WASD to walk, Shift to run, I to cycle drivers, E to interact, and R to return. Hold U from the car for the skyline.
- **New York** includes textured survey buildings, illuminated floors and 150 room plans using a library of 554 CC0 model entries. Suitable street-facing walls have interactive entrances. Layouts, floor counts and lighting are approximations. The lift and stair interactions switch floors.
- **Navigation** adds next-turn distance and the offline city background behind the street graph. Online destinations outside bundled regions need an internet connection.
- **Installing** now uses an indexed pack for 12,364 tiles. Settings includes automatic menu updates, resumable downloads and a manual retry after a failed update. If a previous version is looping, run this Setup directly.

The Windows build checks driving, rigs, interiors, installation, profile preservation and the update helper before publishing. Performance varies by hardware and traffic density.

### Included from the previous update

- Warmer sunlight and cooler sky light bring out paint, pavement and building detail. Nearby streetlamps brighten at dusk and the closest traffic signal casts light in its current color.
- Live World now samples clouds through a layer of moving air. Waves reflect the sky and sun, with water color changing by depth and viewing angle. Reflections do not include surrounding scenery.
- The renderer skips hidden scenery and groups compatible draws. Street lighting is limited to three nearby lamps and one signal to keep the cost predictable.

- **Settings → Graphics API** lets you switch between DirectX 11 and DirectX 12 (11On12) on Windows. Restart the app to apply a change. The label reports the active driver. DirectX 11 remains the default.
- **Graphics quality → Performance** reduces distant scenery detail, uses lighter shadows and disables multisample antialiasing during driving. It keeps the original car meshes and driving physics. Choose Balanced, High or Ultra to restore the previous rendering options.
- Ground layers use local coordinates to reduce overlap. Sloped roads follow terrain folds more closely.

For a 60 FPS target, try Performance with 720p, Compact view distance, adaptive resolution on and a frame rate target of 60. Actual frame rates depend on your GPU, vehicle and location. DirectX 12 uses the Windows D3D11On12 compatibility layer and may be slower on some systems.

Open **Settings → Windows updates** to install over your current version. Your driver profile carries over.
