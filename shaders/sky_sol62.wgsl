// Sol 6.2-Inspired Bruneton / Hillaire Atmospheric Scattering & Cirrus Sky Shader

struct Scene {
    view_proj: mat4x4<f32>,
    inv_view_proj: mat4x4<f32>,
    eye: vec4f,
    sun: vec4f,         // xyz = sun direction, w = sun intensity
    weather: vec4f,     // x = wind, y = overcast, z = clarity, w = swell_morph
}

@group(0) @binding(0) var<uniform> scene: Scene;

struct SkyOut {
    @builtin(position) pos: vec4f,
    @location(0) ndc: vec2f,
}

@vertex
fn sky_vertex(@builtin(vertex_index) id: u32) -> SkyOut {
    let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[id];
    return SkyOut(vec4f(p, 0.99999, 1.0), p);
}

fn rayleigh_phase(cos_theta: f32) -> f32 {
    return 0.0596831 * (1.0 + cos_theta * cos_theta);
}

fn mie_phase(cos_theta: f32, g: f32) -> f32 {
    let g2 = g * g;
    return (1.0 - g2) / (12.56637 * pow(max(1.0 + g2 - 2.0 * g * cos_theta, 0.001), 1.5));
}

fn cirrus_noise(p: vec2f) -> f32 {
    let a = sin(p.x * 1.9 + p.y * 0.7) * cos(p.y * 2.3 - p.x * 0.6);
    let b = sin(p.x * 4.7 - p.y * 3.1) * 0.45;
    return (a + b) * 0.5 + 0.5;
}

@fragment
fn sky_shade(in: SkyOut) -> @location(0) vec4f {
    let far_world = scene.inv_view_proj * vec4f(in.ndc, 0.99999, 1.0);
    let ray = normalize(far_world.xyz / far_world.w - scene.eye.xyz);
    let sun_dir = normalize(scene.sun.xyz);

    let mu = dot(ray, sun_dir);
    let elev = max(ray.y, 0.0);
    let optical_depth = 1.0 / (elev + 0.14);

    // Rayleigh & Mie scattering coefficients (Bruneton/Hillaire spectral fit)
    let beta_r = vec3f(0.0058, 0.0135, 0.0331);
    let beta_m = vec3f(0.0038);
    let sun_elev = sun_dir.y;
    let sun_optical = 1.0 / (max(sun_elev, 0.02) + 0.16);
    let sun_transmittance = exp(-(beta_r * 1.45 + beta_m * 0.9) * sun_optical * 3.2);

    let zenith_azure = vec3f(0.08, 0.36, 0.92);
    let horizon_glow = mix(vec3f(0.95, 0.52, 0.24), vec3f(0.55, 0.80, 0.99), smoothstep(0.0, 0.36, sun_elev));
    let rayleigh = mix(zenith_azure, horizon_glow, pow(1.0 - elev, 3.2)) * rayleigh_phase(mu) * 2.4;

    let mie = sun_transmittance * mie_phase(mu, 0.78) * 1.85;
    let sun_disc = smoothstep(0.99965, 0.99988, mu) * sun_transmittance * 24.0;

    // Night stars + subtle twilight airglow
    let night_factor = 1.0 - smoothstep(-0.08, 0.10, sun_elev);
    let night_sky = vec3f(0.012, 0.022, 0.048) + vec3f(0.01, 0.02, 0.04) * (1.0 - elev);

    var sky = (rayleigh + mie) * max(sun_elev * 1.45 + 0.18, 0.05) * scene.sun.w * 0.45 + sun_disc;
    sky = mix(sky, night_sky, night_factor);

    // High-altitude cirrus streaks
    if (ray.y > 0.02) {
        let cirrus_uv = ray.xz / (ray.y + 0.16) * 1.6 + vec2f(scene.eye.w * 0.002, 0.0);
        let streak = smoothstep(0.58, 0.92, cirrus_noise(cirrus_uv)) * smoothstep(0.02, 0.22, ray.y);
        let cirrus_col = mix(vec3f(0.95, 0.78, 0.65), vec3f(0.98, 0.99, 1.0), smoothstep(0.0, 0.4, sun_elev));
        sky = mix(sky, cirrus_col * max(0.15, scene.sun.w * 0.25), streak * 0.28 * (1.0 - scene.weather.y * 0.5));
    }

    // Overcast atmospheric dampening
    let overcast_col = vec3f(0.38, 0.44, 0.50) * max(0.15, scene.sun.w * 0.28);
    sky = mix(sky, overcast_col, scene.weather.y * 0.78);
    return vec4f(max(sky, vec3f(0.0)), 1.0);
}
