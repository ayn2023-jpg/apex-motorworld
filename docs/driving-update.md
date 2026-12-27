## GT 1:1 Hudson · 1.10.5

[Download Windows Setup](https://github.com/ayn2023-jpg/apex-motorworld/releases/download/grand-touring-v1.10.5/Grand.Touring.Setup.exe) or open **Settings → Windows updates** in your installed game.

**New in 1.10.5**

- Jump with **Space** on foot. Both players bend their legs for takeoff and landing. Running increases jump height. Space still works as the handbrake in a vehicle.
- Press **F** to reload or let an empty magazine reload automatically. Look for ejected casings, dropped magazines, recoil, smoke during bursts and temporary impact marks. The four imported meshes are game interpretations of the named selections.
- Pedestrians may flee, confront you or return fire. The HUD shows health. At zero health you return to your vehicle. Blood effects are optional under graphics settings and default to off.
- Step onto a moving escalator at the entrance end of a gallery. Upper levels overlook the atrium. Look for pendant lamps, computer counters and glass rails. NYC trees now have four crown shapes.

**Explore on foot.** Stop the car and press **Enter**. Move the mouse to look around. Press **I** to switch between Trevor and Mason. The six previous imported characters now walk the streets and can flee, confront you or call out. Adjust Road and effects and the master volume to hear them.

**Choose gear.** Hold **Tab**, point to a slot and release. Scroll for quick changes. Hold right mouse to aim and use left mouse to fire. Glock 17, AK-47, AR-17 and a scoped sniper are available immediately. For the minigun, open **M**, fast travel to one of 15 NYC range shops, leave the car and press **E**. The unlock stays in your profile.

**Walk into a marked entrance.** Larger interiors use the connected survey geometry to size an open central floor with lounges, breakable glass, plants and storefronts. Walk on the stairs, or press **E** by the lift, step inside, type the floor number and press **Enter**. Press **E** to leave the cabin. Use **G** for small movable props. **R** returns you to the car.

Interiors are generated floor by floor. Door placement needs an accessible street-facing wall. The floor selector uses [NYC PLUTO](https://data.cityofnewyork.us/d/64uk-42ks) lot records where a match is plausible and estimates other heights. Real floor plans and universal building access are not included.

**Lighting.** Split-toned ACES, a small color lookup cube, warmer sunsets and clearer shallows run on the current Three.js renderer. Settings includes optional single-ray reflections of modeled skylight and shopfront planes on atrium floors. This effect does not use hardware DXR.

Choose **Auto · Adaptive graphics** in Settings before starting a drive. Auto adjusts resolution, scenery distance, vegetation and shadows.

Download **Grand.Touring.Setup.exe** under Assets. Close any running game and open Setup once. Launch **GT 1-1** from Start. There is no preview ZIP to extract or DirectX launcher to choose.

Hudson continues the 1.9.32 desktop game on Electron and Three.js. It keeps World, Japan, the surveyed NYC map, cockpit views, flight, your music controls and the original Garage. The experimental standalone launcher is excluded.

- **Explore** by pressing Enter while stopped, WASD to walk, Shift to run, I to switch players, E to interact, and R to return. Hold U from the car for the skyline.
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
