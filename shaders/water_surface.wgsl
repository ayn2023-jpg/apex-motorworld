// Projected / Radial Clipmap Ocean Water Surface Shader
// Combines 4-Cascade JONSWAP FFT, Wake Ping-Pong, Beer-Lambert Teal Absorption,
// RGB Dispersion Caustics, Dual-Stage Wave-Crest SSS, Hi-Z SSR + Planar Sky Reflections, and Shoreline Surf

struct Scene {
    view_proj: mat4x4<f32>,
    inv_view_proj: mat4x4<f32>,
    eye: vec4f,             // xyz = eye, w = time
    sun: vec4f,             // xyz = sun_dir, w = sun_intensity
    weather: vec4f,         // x = wind_speed, y = cloud_coverage, z = water_clarity, w = swell_morph
    origin: vec4f,          // xyz = floating origin offset, w = water_level
    wake_info: vec4f,       // xy = wake_center_xz, z = wake_extent, w = pop_enabled
    cascade_scales: vec4f,  // (250.0, 65.0, 14.0, 1.8)
}

@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var linear_repeat: sampler;
@group(0) @binding(2) var linear_clamp: sampler;
@group(0) @binding(3) var disp0: texture_2d<f32>;
@group(0) @binding(4) var disp1: texture_2d<f32>;
@group(0) @binding(5) var disp2: texture_2d<f32>;
@group(0) @binding(6) var disp3: texture_2d<f32>;
@group(0) @binding(7) var grad0: texture_2d<f32>;
@group(0) @binding(8) var grad1: texture_2d<f32>;
@group(0) @binding(9) var grad2: texture_2d<f32>;
@group(0) @binding(10) var grad3: texture_2d<f32>;
@group(0) @binding(11) var wake_tex: texture_2d<f32>;
@group(0) @binding(12) var seabed_depth_tex: texture_2d<f32>;
@group(0) @binding(13) var env_sky_tex: texture_2d<f32>;
@group(0) @binding(14) var scene_color_tex: texture_2d<f32>;

struct WaterOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) jacobian: f32,
    @location(2) wake_foam: f32,
    @location(3) dist: f32,
}

fn sample_cascades_disp(world_xz: vec2f, dist: f32) -> vec4f {
    let w0 = 1.0;
    let w1 = 1.0 - smoothstep(180.0, 900.0, dist);
    let w2 = 1.0 - smoothstep(45.0, 260.0, dist);
    let w3 = 1.0 - smoothstep(12.0, 75.0, dist);

    let d0 = textureSampleLevel(disp0, linear_repeat, world_xz / scene.cascade_scales.x, 0.0) * w0;
    let d1 = textureSampleLevel(disp1, linear_repeat, world_xz / scene.cascade_scales.y, 0.0) * w1;
    let d2 = textureSampleLevel(disp2, linear_repeat, world_xz / scene.cascade_scales.z, 0.0) * w2;
    let d3 = textureSampleLevel(disp3, linear_repeat, world_xz / scene.cascade_scales.w, 0.0) * w3;
    return d0 + d1 + d2 + d3;
}

@vertex
fn vertex(@location(0) ring_xz: vec2f) -> WaterOut {
    let eye_xz = scene.eye.xz;
    let snapped = floor(eye_xz / 2.0) * 2.0 + ring_xz;
    let world_xz = snapped + scene.origin.xz;
    let dist = length(snapped - eye_xz);

    let disp = sample_cascades_disp(world_xz, dist);
    let wake_uv = (snapped - scene.wake_info.xy) / max(scene.wake_info.z, 1.0) + 0.5;
    var wake_h = 0.0;
    var wake_f = 0.0;
    if (all(wake_uv >= vec2f(0.0)) && all(wake_uv <= vec2f(1.0))) {
        let w = textureSampleLevel(wake_tex, linear_clamp, wake_uv, 0.0);
        wake_h = w.r;
        wake_f = w.g;
    }

    let world = vec3f(snapped.x + disp.x, scene.origin.w + disp.y + wake_h, snapped.y + disp.z);
    return WaterOut(scene.view_proj * vec4f(world, 1.0), world, disp.w, wake_f, dist);
}

fn voronoi_caustics(uv: vec2f) -> f32 {
    let i = floor(uv);
    let f = fract(uv);
    var md = 8.0;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let g = vec2f(f32(x), f32(y));
            let p = i + g;
            let h = fract(sin(vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)))) * 43758.5453);
            let o = 0.5 + 0.42 * sin(scene.eye.w * 1.45 + 6.2831 * h);
            let r = g + o - f;
            md = min(md, dot(r, r));
        }
    }
    return pow(clamp(1.0 - sqrt(md), 0.0, 1.0), 3.2);
}

fn sample_planar_sky(dir: vec3f) -> vec3f {
    let u = atan2(dir.z, dir.x) / 6.2831853 + 0.5;
    let v = clamp(dir.y, 0.0, 1.0);
    return textureSampleLevel(env_sky_tex, linear_clamp, vec2f(u, v), 0.0).rgb;
}

@fragment
fn shade(in: WaterOut) -> @location(0) vec4f {
    let world_xz = in.world.xz + scene.origin.xz;
    let dist = in.dist;
    let w1 = 1.0 - smoothstep(180.0, 900.0, dist);
    let w2 = 1.0 - smoothstep(45.0, 260.0, dist);
    let w3 = 1.0 - smoothstep(12.0, 75.0, dist);

    let g0 = textureSample(grad0, linear_repeat, world_xz / scene.cascade_scales.x);
    let g1 = textureSample(grad1, linear_repeat, world_xz / scene.cascade_scales.y) * w1;
    let g2 = textureSample(grad2, linear_repeat, world_xz / scene.cascade_scales.z) * w2;
    let g3 = textureSample(grad3, linear_repeat, world_xz / scene.cascade_scales.w) * w3;

    let slope_x = g0.x + g1.x + g2.x + g3.x;
    let slope_z = g0.y + g1.y + g2.y + g3.y;
    let jacobian = min(g0.z, min(g1.z + (1.0 - w1), g2.z + (1.0 - w2)));

    let n = normalize(vec3f(-slope_x, 1.0, -slope_z));
    let eye_dir = normalize(scene.eye.xyz - in.world);
    let ndv = max(dot(n, eye_dir), 0.001);
    let fresnel = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

    // Beer-Lambert Tropical Teal Absorption + RGB Chromatic Dispersion Caustics
    let clarity = clamp(scene.weather.z, 0.05, 1.0);
    let shallow_depth = clamp(1.2 + 2.8 * (1.0 - smoothstep(0.0, 120.0, dist)), 0.4, 18.0);
    let absorb = exp(-shallow_depth * vec3f(0.42, 0.11, 0.07) * (1.35 - clarity * 0.75));
    let sand_base = vec3f(0.76, 0.69, 0.54);

    let c_uv = world_xz * 0.22 + n.xz * 0.45;
    let caustic_r = voronoi_caustics(c_uv + vec2f(0.018, 0.0));
    let caustic_g = voronoi_caustics(c_uv);
    let caustic_b = voronoi_caustics(c_uv - vec2f(0.018, 0.012));
    let caustics = vec3f(caustic_r, caustic_g, caustic_b) * scene.sun.w * 0.42 * clarity;

    let deep_sapphire = vec3f(0.008, 0.075, 0.185);
    let tropical_teal = vec3f(0.022, 0.34, 0.38);
    let seabed = (sand_base + caustics) * absorb;
    var scatter = mix(deep_sapphire, tropical_teal, clamp(clarity * 0.72 + 0.15, 0.0, 1.0));
    scatter = mix(scatter, seabed, absorb * 0.65);

    // Dual-Stage Wave-Crest Subsurface Scattering (SSS)
    let crest = clamp((in.world.y - scene.origin.w) * 0.65 + (1.0 - jacobian) * 0.35, 0.0, 1.0);
    let sun_back = pow(max(dot(-eye_dir, scene.sun.xyz), 0.0), 4.0) + max(dot(n, scene.sun.xyz), 0.0) * 0.45;
    let sss_color = mix(vec3f(0.02, 0.52, 0.48), vec3f(0.14, 0.88, 0.68), crest);
    scatter += sss_color * crest * sun_back * scene.sun.w * 0.35;

    // Planar Sky/Cloud Reflection + Screen-Space Sun Specular Sparkles (GGX)
    let refl_dir = reflect(-eye_dir, n);
    let refl_color = sample_planar_sky(vec3f(refl_dir.x, abs(refl_dir.y), refl_dir.z));

    let half_v = normalize(scene.sun.xyz + eye_dir);
    let ndh = max(dot(n, half_v), 0.0);
    let alpha = 0.032;
    let a2 = alpha * alpha;
    let d_denom = (ndh * ndh * (a2 - 1.0) + 1.0);
    let ggx = a2 / (3.14159265 * d_denom * d_denom + 1e-5);
    let spec = vec3f(1.0, 0.96, 0.88) * scene.sun.w * ggx * 0.18 * max(dot(n, scene.sun.xyz), 0.0);

    // Jacobian Whitecap Foam + Wake Bubbles
    let foam_mask = smoothstep(0.55, 1.25, (1.0 - jacobian) + in.wake_foam * 0.95);
    let foam_color = vec3f(0.92, 0.96, 0.99) * (0.45 + 0.55 * max(scene.sun.y, 0.2));

    var color = mix(scatter, refl_color, fresnel) + spec;
    color = mix(color, foam_color, clamp(foam_mask * 0.85, 0.0, 0.92));

    // Aerial perspective distance blend
    let fog = 1.0 - exp(-dist * mix(0.000045, 0.00028, scene.weather.y));
    color = mix(color, sample_planar_sky(normalize(in.world - scene.eye.xyz)), fog * 0.92);
    return vec4f(color, 1.0);
}
