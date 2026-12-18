# GT 1:1

**[Download GT 1:1 for Windows x64 (`GT 1-1.exe`)](https://github.com/ayn2023-jpg/apex-motorworld/releases/download/v1.0.0/GT.1-1.exe)** · **[Release v1.0.0 & SHA-256 Checksum](https://github.com/ayn2023-jpg/apex-motorworld/releases/tag/v1.0.0)**

**GT 1:1** is a 100% standalone native Windows desktop open-world driving and flight simulator built with Python 3.11+, `wgpu-py` (Vulkan primary with DirectX 12 / OpenGL fallback), `glfw`, and `imgui-bundle`.

## Preserved Original Vehicles & Physics
- **17 Original Cars** (Vesper Sport Car, Sport Sedan, Grand Tourer, Mid-Engine Supercar, Rear-Engine Coupe, Muscle Coupe, Hot Hatch, Executive Sedan, Boxy Off-Roader, Luxury SUV, Luxury Limousine, Electric Fastback, Retro City Car, C44 Formula Car, Delivery Truck, Zedone City Bus, DAF XF 2013 Semi) with animated steering/wheels, metallic clearcoat reflections, and full tuning options.
- **10 Original Airplanes** (Classic Widebody, Airbus A320, Boeing 737 MAX 8, Narrowbody 39, Regional Jet 33, Long-Haul 74, Passenger Jet 44/48, 737 MAX 8 Experimental, A380 Experimental) with autoland, flaps, gear, and full flight dynamics.
- **120 Hz Vectorized BVH Solver** (`engine/physics_bvh.py`) feeding ground, bridge, and runway contact normals directly into the original driving and flight runtime.

## Engine & World Features
- **4-Cascade JONSWAP FFT Ocean** (`fft_ocean.wgsl`, `wake_sim.wgsl`, `water_surface.wgsl`) with Beer-Lambert teal absorption, RGB caustics, wave-crest SSS, and interactive wakes/rotor wash.
- **Sol 6.2 Atmosphere, Volumetric Clouds & God Rays** (`sky_sol62.wgsl`, `clouds.wgsl`, `god_rays.wgsl`).
- **GTA 6 Sun-Drenched Lighting & 200x Color Pop** (`surface_pbr.wgsl`, `radiance_cascades.wgsl`, `taa.wgsl`, `auto_exposure.wgsl`, `bloom.wgsl`, `color_grade.wgsl`) with 3-cascade PCSS shadows and single-pass sRGB output.
- **Real-World Aviation GIS Airports & 50m SDF Grading** starting at KMSP (`44.8820, -93.2218`) with presets for Cottage Grove/Woodbury MN, Miami MIA, Los Angeles LAX, New York JFK, Honolulu PHNL, and all 7 offline Japan regions.
- **Zero-Setup MQTT TLS Multiplayer** (`wss://broker.emqx.io:8084/mqtt`) + **Pro 4K Ultra / 1000 FPS Mode**.

## Build from Source on Windows x64

```powershell
python -m pip install -r requirements-native.txt
./tools/build-native.ps1
```

Or run directly from source:

```powershell
python main.py
```
