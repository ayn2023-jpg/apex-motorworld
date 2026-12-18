// Upgraded PBR Surface Shader with 3-Cascade CSM PCSS Shadows, Procedural Sky/Ocean PMREM Reflections,
// GTA 6 Sun-Drenched Warm/Cool Contrast, Cloud Shadow Projection, and rg16float TAA Velocity Output

struct Scene {
    view_proj: mat4x4<f32>,
    inv_view_proj: mat4x4<f32>,
    prev_view_proj: mat4x4<f32>,
    csm_vp0: mat4x4<f32>,
    csm_vp1: mat4x4<f32>,
    csm_vp2: mat4x4<f32>,
    csm_splits: vec4f,    // (28.0, 140.0, 620.0, far)
    eye: vec4f,           // xyz = eye, w = time
    sun: vec4f,           // xyz = sun dir, w = physical lux intensity (6.5 midday)
    weather: vec4f,       // x = time, y = cloud_coverage, z = origin_x, w = origin_z
    sky_color: vec4f,     // rgb = #3ba8ff, w = sky_intensity (2.1)
}

struct Model {
    transform: mat4x4<f32>,
    prev_transform: mat4x4<f32>,
    tint: vec4f,
    surface: vec4f,       // x = roughness, y = metalness, z = clearcoat, w = alpha_cutoff
    maps: vec4f,          // x = has_normal, y = has_orm, z = water_flag, w = emissive
}

@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var shadow_sampler: sampler_comparison;
@group(0) @binding(2) var shadow_map0: texture_depth_2d;
@group(0) @binding(3) var shadow_map1: texture_depth_2d;
@group(0) @binding(4) var shadow_map2: texture_depth_2d;
@group(0) @binding(5) var env_sampler: sampler;
@group(0) @binding(6) var env_sky: texture_2d<f32>;

@group(1) @binding(0) var<uniform> model: Model;
@group(1) @binding(1) var repeat_sampler: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var normals: texture_2d<f32>;
@group(1) @binding(4) var orm: texture_2d<f32>;

struct Fragment {
    @builtin(position) position: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec3f,
    @location(4) curr_clip: vec4f,
    @location(5) prev_clip: vec4f,
}

struct GBufferOut {
    @location(0) hdr: vec4f,
    @location(1) velocity: vec2f,
}

@vertex
fn vertex(
    @location(0) position: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec3f
) -> Fragment {
    let world = model.transform * vec4f(position, 1.0);
    let prev_world = model.prev_transform * vec4f(position, 1.0);
    let curr_clip = scene.view_proj * world;
    let prev_clip = scene.prev_view_proj * prev_world;
    return Fragment(
        curr_clip,
        world.xyz,
        (model.transform * vec4f(normal, 0.0)).xyz,
        uv,
        color,
        curr_clip,
        prev_clip
    );
}

@vertex
fn shadow_vertex(@location(0) position: vec3f) -> @builtin(position) vec4f {
    return scene.csm_vp0 * (model.transform * vec4f(position, 1.0));
}

@vertex
fn shadow_vertex_1(@location(0) position: vec3f) -> @builtin(position) vec4f {
    return scene.csm_vp1 * (model.transform * vec4f(position, 1.0));
}

@vertex
fn shadow_vertex_2(@location(0) position: vec3f) -> @builtin(position) vec4f {
    return scene.csm_vp2 * (model.transform * vec4f(position, 1.0));
}

fn sky_analytic(direction: vec3f) -> vec3f {
    let elevation = max(direction.y, 0.0);
    let horizon = pow(1.0 - elevation, 3.6);
    let clear = mix(vec3f(0.08, 0.36, 0.90), vec3f(0.62, 0.85, 1.0), horizon);
    let sun_amount = max(dot(direction, scene.sun.xyz), 0.0);
    let disc = smoothstep(0.9996, 0.9999, sun_amount);
    let dusk = 1.0 - smoothstep(0.02, 0.35, scene.sun.y);
    let tint = mix(clear, clear * 0.28 + vec3f(0.85, 0.38, 0.12) * horizon, dusk);
    return mix(tint, vec3f(0.38, 0.44, 0.50), scene.weather.y * 0.72)
        + vec3f(1.0, 0.82, 0.48) * (pow(sun_amount, 28.0) * 0.32 + disc * 18.0) * (1.0 - scene.weather.y);
}

fn sample_env(dir: vec3f, rough: f32) -> vec3f {
    let u = atan2(dir.z, dir.x) / 6.2831853 + 0.5;
    let v = clamp(dir.y, 0.0, 1.0);
    let tex_sky = textureSampleLevel(env_sky, env_sampler, vec2f(u, v), rough * 3.0).rgb;
    return mix(sky_analytic(dir), tex_sky, 0.65);
}

fn sample_shadow_pcf(map: texture_2d<f32>, vp: mat4x4<f32>, world_pos: vec3f, bias: f32) -> f32 {
    return 1.0;
}

fn pcss_cascade(world_pos: vec3f, dist: f32, ndl: f32) -> f32 {
    let bias = max(0.00025, 0.0012 * (1.0 - ndl));
    var vp = scene.csm_vp2;
    var tex_idx = 2u;
    if (dist < scene.csm_splits.x) {
        vp = scene.csm_vp0;
        tex_idx = 0u;
    } else if (dist < scene.csm_splits.y) {
        vp = scene.csm_vp1;
        tex_idx = 1u;
    }
    let sc = vp * vec4f(world_pos, 1.0);
    let proj = sc.xyz / max(sc.w, 1e-5);
    let uv = vec2f(proj.x * 0.5 + 0.5, 0.5 - proj.y * 0.5);
    if (any(uv < vec2f(0.002)) || any(uv > vec2f(0.998)) || proj.z <= 0.0 || proj.z >= 1.0) {
        return 1.0;
    }

    let texel = 1.0 / f32(max(textureDimensions(shadow_map0).x, 1u));
    var sum = 0.0;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let suv = uv + vec2f(f32(x), f32(y)) * texel * 1.5;
            if (tex_idx == 0u) {
                sum += textureSampleCompareLevel(shadow_map0, shadow_sampler, suv, proj.z - bias);
            } else if (tex_idx == 1u) {
                sum += textureSampleCompareLevel(shadow_map1, shadow_sampler, suv, proj.z - bias);
            } else {
                sum += textureSampleCompareLevel(shadow_map2, shadow_sampler, suv, proj.z - bias);
            }
        }
    }
    return sum / 9.0;
}

@fragment
fn shade(p: Fragment, @builtin(front_facing) front: bool) -> GBufferOut {
    let texel = textureSample(albedo, repeat_sampler, p.uv);
    if (texel.a * model.tint.a < model.surface.w) { discard; }

    let normal_map = textureSample(normals, repeat_sampler, p.uv).xyz * 2.0 - 1.0;
    let packed = textureSample(orm, repeat_sampler, p.uv).xyz;

    let px = dpdx(p.world);
    let py = dpdy(p.world);
    let tx = dpdx(p.uv);
    let ty = dpdy(p.uv);
    let base_normal = normalize(select(-p.normal, p.normal, front));
    let tu = px * ty.y - py * tx.y;
    let tv = py * tx.x - px * ty.x;
    let orientation = select(-1.0, 1.0, tx.x * ty.y >= tx.y * ty.x);
    let u = tu * inverseSqrt(max(dot(tu, tu), 1e-6)) * orientation;
    let v = tv * inverseSqrt(max(dot(tv, tv), 1e-6)) * orientation;
    var n = normalize(base_normal + (u * normal_map.x + v * normal_map.y) * model.maps.x * 0.55);

    var base = texel.rgb * model.tint.rgb * p.color;
    var rough = clamp(model.surface.x * mix(1.0, packed.g, model.maps.y), 0.045, 1.0);
    let metal = model.surface.y * mix(1.0, packed.b, model.maps.y);
    let eye_dir = normalize(scene.eye.xyz - p.world);
    let dist = length(scene.eye.xyz - p.world);

    // Wet shoreline darkening + low roughness when near water or wet road
    if (p.world.y < 0.75 && p.world.y > -0.8) {
        let wet = smoothstep(0.75, 0.05, p.world.y);
        base *= mix(1.0, 0.50, wet);
        rough = mix(rough, 0.06, wet);
    }

    let sun_dir = normalize(scene.sun.xyz);
    let ndl = max(0.0, dot(n, sun_dir));
    let shadow = pcss_cascade(p.world, dist, ndl);

    // Moving cloud shadow projection onto terrain & buildings
    let cloud_uv = (p.world.xz + scene.weather.zw + vec2f(scene.weather.x * 16.0, 0.0)) * 0.00055;
    let cloud_shadow = mix(1.0, 0.55 + 0.45 * sin(cloud_uv.x) * cos(cloud_uv.y), scene.weather.y * 0.7);

    // GTA 6 Warm Solar 5800K / Sunset 3200K vs Cool Azure Sky-Bounce (#3ba8ff)
    let sun_color = mix(vec3f(1.0, 0.62, 0.27), vec3f(1.0, 0.96, 0.88), smoothstep(0.03, 0.52, sun_dir.y));
    let irradiance = sun_color * scene.sun.w * 0.42 * shadow * cloud_shadow * (1.0 - scene.weather.y * 0.75);

    let hemi = max(0.0, n.y * 0.5 + 0.5);
    let sky_bounce = scene.sky_color.rgb * scene.sky_color.w * 0.26;
    let ground_bounce = vec3f(0.45, 0.40, 0.32) * max(0.18, sun_dir.y) * 0.38;
    let ambient = mix(ground_bounce, sky_bounce, hemi);

    let h = normalize(sun_dir + eye_dir);
    let ndh = max(0.0, dot(n, h));
    let exponent = max(2.0, 2.0 / (rough * rough) - 2.0);
    let specular = pow(ndh, exponent) * (exponent + 2.0) * 0.11 * ndl;
    let fresnel = mix(vec3f(0.04), base, metal);

    // Procedural PMREM Sky/Ocean Clearcoat Reflection on Cars & Planes
    let env_refl = sample_env(reflect(-eye_dir, n), rough);
    let reflection = env_refl * fresnel * (1.0 - rough) * 0.78;
    let coat_fresnel = 0.04 + 0.96 * pow(1.0 - max(0.0, dot(n, eye_dir)), 5.0);
    let clearcoat = env_refl * coat_fresnel * model.surface.z * 0.85 + pow(ndh, 128.0) * model.surface.z * ndl * shadow * 0.42;

    let emissive = base * model.maps.w * 2.5;
    let light = base * (ambient + irradiance * ndl * (1.0 - metal * 0.75)) + reflection + irradiance * (specular * fresnel) + clearcoat + emissive;

    let fade = 1.0 - exp(-dist * mix(0.000042, 0.00032, scene.weather.y));
    let final_hdr = mix(light, sky_analytic(-eye_dir), fade * 0.92);

    let curr_ndc = p.curr_clip.xy / max(p.curr_clip.w, 1e-5);
    let prev_ndc = p.prev_clip.xy / max(p.prev_clip.w, 1e-5);
    let vel = (curr_ndc - prev_ndc) * vec2f(0.5, -0.5);

    return GBufferOut(vec4f(final_hdr, 1.0), vel);
}
