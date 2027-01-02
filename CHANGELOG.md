# GT 1:1 changelog

## 1.10.27 · Astoria

- Startup now warms nearby interiors, street textures and driver shaders. The cache adapts to available memory and graphics hardware. Auto targets 1080p and scales under load.
- Cruise and route guidance start passing earlier when the adjacent lane is clear. After contact they can check behind, back up a short distance and retry a pass.
- Frame rates depend on hardware. Some shader and streaming pauses remain on integrated graphics.

## 1.10.26 · SoHo

- Prepare nearby streets, interior layouts, furniture, pedestrian rigs and lighting before the first drive. Show seven loading stages.
- Reuse furnished lobbies and the traffic fleet across blocks. Stagger distant vehicle terrain samples.
- Add five textured Poly Haven models for café and apartment seating and tables.

## 1.10.25 · Tribeca

- Interior floor and wall palettes, café placement, stair and escalator contact and adjacent floor staging.
- Jump recovery, boot contact, vehicle impacts, glass and pointer capture.
- NYC survey worker, pooled traffic and pedestrians, vehicle lighting and cloud resolve.
- [Shader sources](dist/shaders/) · [Model file audit](tools/audit-models.mjs)

## 1.10.24 · Liberty

- Added heading-up maps, End route, a shared cruise target and a rearward view in reverse.
- Updated signal supports and timing, pedestrian clearance, patrol uniforms and waterfront movement.
- Adjusted furniture placement, storefront logos, bloom, and steering grip transitions.

## 1.10.23 · Cloud clarity and city streaming

- Reproject recent cloud samples, increase flight detail at low render scales and brighten daytime cloud interiors before HDR tone mapping.
- Use 800 normal maps and 799 roughness maps with the existing 800 surface colors.
- Decode furniture in a worker, avoid copying district meshes for previews and limit pedestrian texture uploads.

## 1.10.22 · Smaller Windows download

- Enabled lossless LZMA2 compression for full-detail car parts and increased compression for the rest of Setup.
- Compare each installed game file against the packaging source after clean installation and upgrade.

## 1.10.21 · Street skies

- Extended volumetric clouds to open-world ground views, using a smaller sky render target and skipping obstructed pixels.
- Added drifting wisps inside dense cloud, varied sampling by altitude and sharpened nearby cumulus edges.

## 1.10.20 · Cloud detail

- Flight clouds use layered Perlin and Worley detail, sunward self-shadowing, cooler shadows and thin high-altitude cirrus.
- Distance-based erosion, blue-noise sampling and a filtered resolve keep the existing flight ray budget. Aircraft and flight controls are unchanged.

## 1.10.19 · Flight and storefronts

- Added depth-aware flight clouds with a weather-dependent base near 6,000 feet, warmer sunlit edges and violet shadows at dusk.
- Adjusted seated arm reach. Added pedestrian impact contacts, recovery at the landing point and optional blood stains.
- Aligned façade cuts between street and interior views and spread streamed district construction across frames.
- Added 800 distinct ambientCG base colors, 489 matching roughness maps and an exterior atlas.

## 1.10.18 · Steering and traffic

- Tuned steering travel and return for each of the 26 vehicles, with faster centering at road speed.
- Drivers follow the steering column and alternate grips through longer turns. Traffic uses six seated character variants.
- Close traffic can use the same garage model and tuning through boarding. Passenger stops and assisted braking no longer request reverse.
- To reverse manually, release the brake after stopping and hold it again.

## 1.10.17 · NYC interactions

The four tags below mark cumulative source revisions of the same game. The Windows update uses 1.10.17 to preserve version ordering. See [release notes](docs/driving-update.md) and [payload manifests](build-manifests).

| Source tag | Changes |
| --- | --- |
| v0.1.0-NYCWorld | Terrain-relative foundations, provider backoff, stale tile fallback, lift staging, seated return position, fixture emission, camera and curb smoothing |
| v0.2.0-LivingCity | Door clearance and passenger-side paths, traffic yielding, sidewalk spacing, hand props and vehicle knockdown recovery |
| v0.3.0-LawAndVoices | Sightlines, last reported position, foot patrol and arrest, witness calls, 32 kbps Opus, four simultaneous voices and 1,000 DSP profiles |
| v0.4.0-CombatAndPickups | Firearms switch, unarmed strikes, dropped sidearms, 512 persistent casing/magazine slots, non-graphic impacts, door reach, stalled audio cleanup and outdoor rendering changes |

### Test coverage

Run Node 24 from the repository root. Run each script separately with Node.

- tools/check-city-audit.mjs exercises 24 angled/straight entrances, mesh restoration, scene removal, seats, camera bounds and 3/60-floor return trips with repeated exit requests.
- tools/check-rooms.mjs tests 150 layout definitions, lamp and fixture state, rig animation, paired hinges, blocked doors, glazing and vertical travel.
- tools/check-city-operations.mjs, tools/check-driving.mjs and tools/check-handling.mjs cover pursuit, occlusion, wanted decay, ignition, rail, navigation and vehicle dynamics.
- tools/check-street.mjs and tools/check-debris.mjs exercise pedestrian reactions, disabling return fire, debris rollover, floor isolation, cleanup and HTTP 403 backoff.
- tools/check-survey-voice.mjs and tools/check-world.mjs use Playwright and Chromium. Set GT_PLAYWRIGHT to the Playwright module URL and GT_CHROME to the Chrome executable if needed. Five sampled survey tiles had finite elevations. The bridge suite entered and exited 11 crossings across three cities.
- The Windows workflow verifies installed size below 4,000,000,000 bytes, updater checksums, profile retention and relaunch from 1.10.16 before publication.

### Outstanding limitations

A 40-frame Midtown sample in headless Chrome on Intel Graphics (ANGLE D3D11, performance preset) measured 12.6 animation callbacks per second. The 60 FPS target remains open. No sustained hardware benchmark or exhaustive RAM/VRAM leak test was completed. Scene cleanup checks do not measure driver allocations.

Hudson uses Three.js, survey archives, IndexedDB, custom collision and Web Audio. Voice variants share four recording banks. Jaw movement needs compatible morph targets. Police visibility uses building cells and interior state. Props use bounded gravity and contact approximations. The tests sample interactions and locations, with no guarantee of universal clearance, perfect grip or traffic flow.
