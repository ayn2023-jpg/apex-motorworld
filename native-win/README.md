# Grand Touring 1:1 — native DirectX preview

Extract the entire Windows artifact before opening GrandTouring.exe. Start with D3D11. The D3D12 artifact is a separate build. Keep the Scripts, assets and runtime DLLs together.

Drive with WASD or the arrow keys. Space applies the handbrake. Press P to park, R to reset, N for the next car, T for the next track and F5 to reload.

This development build uses Babylon Native and the same physics, vehicle specifications, road curves and procedural landscape generators as the installed edition. The JavaScript engine runs locally. Three.js supplies CPU geometry and math only. No Electron or WebGL renderer is launched.

This is a circuit preview. The bundled city data is not yet connected to the native scene. World streaming, flight, traffic, the garage UI, multiplayer, cockpit controls, wheel animation and the installed updater still require porting. Vehicle alignment, native shader output and performance need hardware testing. Keep your installed version.

Build sources are in native-win and .github/workflows/build-windows.yml. The Windows host is based on Babylon Native's MIT-licensed Win32 sample pinned in the workflow. The build uses the upstream project's CMake target and substitutes the game entry script.
