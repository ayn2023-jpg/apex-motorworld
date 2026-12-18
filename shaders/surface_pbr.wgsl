// GT 1:1 Master Surface PBR Shader
// - Physical Solar Lux (6.5 midday 5800K -> 4.8 sunset 3200K) + Cool Azure Sky Hemisphere (#3ba8ff * 2.1)
// - 3-Cascade Directional Shadow Maps with PCSS Soft Penumbra & Receiver-Plane Bias (0.00025)
// - Full Metallic Clearcoat Environment Reflections for Original Cars & Airplanes
// - Dual MRT output: @location(0) linear rgba16float HDR + @location(1) rg16float TAA velocity

struct Scene {
    view_proj: mat4x4<f32>,
    prev_view_proj: mat4x4<f32>,
    inv_view_proj: mat4x4<f32>,
    eye: vec4f,             // xyz = eye, w = time
    sun: vec4f,             // xyz = sun_dir, w = sun_intensity (6.5 midday linear lux)
    weather: vec4f,         // x = time_sec, y = overcast, z = wetness, w = snow
    sky_info: vec4f,        // rgb = sky_color (#3ba8ff), w = sky_intensity (2.1)
    csm_splits: vec4f,      // x, y, z = cascade far depths, w = pop_enabled
    csm_mats: array<mat4x4<f32>, 3>,
}

struct Model {
    transform: mat4x4<f32>,
    prev_transform: mat4x4<f32>,
    tint: vec4f,            // rgba
    surface: vec4f,         // x = roughness, y = metalness, z = clearcoat, w = alpha_cutoff
    maps: vec4f,            // x = normal_strength, y = orm_strength, z = flags, w = emissive_strength
}

@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var shadow_map: texture_depth_2d_array;
@group(0) @binding(2) var shadow_samp: sampler_comparison;
@group(0) @binding(3) var env_sky: texture_2d<f32>;
@group(0) @binding(4) var linear_clamp: sampler;

@group(1) @binding(0) var<uniform> model: Model;
@group(1) @binding(1) var repeat_sampler: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var normals: texture_2d<f32>;
@group(1) @binding(4) var orm: texture_2d<f32>;

struct VertexOut {
    @builtin(position) position: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec3f,
    @location(4) curr_clip: vec4f,
    @location(5) prev_clip: vec4f,
}

struct FragOut {
    @location(0) hdr_color: vec4f,
    @location(1) velocity: vec2f,
}

@vertex
fn vertex(
    @location(0) position: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec3f,
) -> VertexOut {
    let world = model.transform * vec4f(position, 1.0);
    let prev_world = model.prev_transform * vec4f(position, 1.0);
    let curr_clip = scene.view_proj * world;
    let prev_clip = scene.prev_view_proj * prev_world;
    let world_norm = (model.transform * vec4f(normal, 0.0)).xyz;
    return VertexOut(curr_clip, world.xyz, world_norm, uv, color, curr_clip, prev_clip);
}

fn sample_env_sky(dir: vec3f) -> vec3f {
    let u = atan2(dir.z, dir.x) / 6.2831853 + 0.5;
    let v = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
    return textureSampleLevel(env_sky, linear_clamp, vec2f(u, v), 0.0).rgb;
}

fn pcss_shadow(world: vec3f, n: vec3f, view_dist: f32) -> f32 {
    var cascade = 2;
    if (view_dist < scene.csm_splits.x) {
        cascade = 0;
    } else if (view_dist < scene.csm_splits.y) {
        cascade = 1;
    }
    let light_pos = scene.csm_mats[cascade] * vec4f(world + n * 0.06, 1.0);
    let proj = light_pos.xyz / max(light_pos.w, 1e-5);
    let uv = vec2f(proj.x * 0.5 + 0.5, 0.5 - proj.y * 0.5);
    if (any(uv < vec2f(0.01)) || any(uv > vec2f(0.99)) || proj.z < 0.0 || proj.z > 1.0) {
        return 1.0;
    }
    // Receiver-plane depth bias (0.00025 base scaled by slope)
    let ndl = max(dot(n, normalize(scene.sun.xyz)), 0.05);
    let bias = 0.00025 * (1.0 + (1.0 - ndl) * 2.5) * f32(cascade + 1);
    let ref_z = clamp(proj.z - bias, 0.0, 1.0);

    let texel = 1.0 / vec2f(textureDimensions(shadow_map));
    let spread = texel * (1.5 + f32(cascade) * 0.85);
    let poisson = array<vec2f, 8>(
        vec2f(-0.9420, -0.3990), vec2f(0.9455, -0.7689),
        vec2f(-0.0941, -0.9293), vec2f(0.3449, 0.2938),
        vec2f(-0.9158, 0.4577), vec2f(-0.8154, -0.8791),
        vec2f(-0.3827, 0.2767), vec2f(0.9748, 0.7564)
    );
    var lit = 0.0;
    for (var i = 0; i < 8; i++) {
        lit += textureSampleCompareLevel(
            shadow_map, shadow_samp, uv + poisson[i] * spread, cascade, ref_z
        );
    }
    return lit * 0.125;
}

@fragment
fn shade(p: VertexOut, @builtin(front_facing) front: bool) -> FragOut {
    let texel = textureSample(albedo, repeat_sampler, p.uv);
    let normal_map = textureSample(normals, repeat_sampler, p.uv).xyz * 2.0 - 1.0;
    let packed = textureSample(orm, repeat_sampler, p.uv).xyz;

    if (texel.a * model.tint.a < model.surface.w) {
        discard;
    }

    let px = dpdx(p.world);
    let py = dpdy(p.world);
    let tx = dpdx(p.uv);
    let ty = dpdy(p.uv);
    let base_normal = normalize(select(-p.normal, p.normal, front));
    let tu = px * ty.y - py * tx.y;
    let tv = py * tx.x - px * ty.x;
    let orientation = select(-1.0, 1.0, tx.x * ty.y >= tx.y * tx.x);
    let u = tu * inverseSqrt(max(dot(tu, tu), 1e-6)) * orientation;
    let v = tv * inverseSqrt(max(dot(tv, tv), 1e-6)) * orientation;

    var n = normalize(base_normal + (u * normal_map.x + v * normal_map.y) * model.maps.x * 0.55);
    var base = texel.rgb * model.tint.rgb * p.color;
    var rough = clamp(model.surface.x * mix(1.0, packed.g, model.maps.y), 0.045, 1.0);
    let metal = clamp(model.surface.y * mix(1.0, packed.b, model.maps.y), 0.0, 1.0);
    let ao = mix(1.0, packed.r, model.maps.y);

    // Rain wetness darkening and gloss boost
    let wet = clamp(scene.weather.z, 0.0, 1.0);
    rough = mix(rough, max(0.06, rough * 0.35), wet * 0.65);
    base *= (1.0 - wet * 0.22);

    let eye_vec = scene.eye.xyz - p.world;
    let view_dist = length(eye_vec);
    let eye_dir = eye_vec / max(view_dist, 1e-5);
    let sun_dir = normalize(scene.sun.xyz);
    let sun_elev = sun_dir.y;

    // Physical Solar Lux (5800K warm midday #fff5e0 -> 3200K golden sunset #ff9e44)
    let sunset_tint = vec3f(1.0, 0.619, 0.266);
    let midday_tint = vec3f(1.0, 0.961, 0.878);
    let sun_color = mix(sunset_tint, midday_tint, smoothstep(0.02, 0.45, sun_elev));
    let sun_lux = scene.sun.w * (1.0 - scene.weather.y * 0.78) * max(smoothstep(-0.04, 0.14, sun_elev), 0.04);
    let irradiance = sun_color * sun_lux;

    let ndl = max(dot(n, sun_dir), 0.0);
    let shadow = pcss_shadow(p.world, base_normal, view_dist);

    // Cool Azure Sky Hemisphere (#3ba8ff * sky_intensity 2.1) + Warm Ground Bounce
    let hemi = n.y * 0.5 + 0.5;
    let sky_bounce = scene.sky_info.rgb * scene.sky_info.w * 0.18 * max(sun_elev + 0.28, 0.12);
    let ground_bounce = vec3f(0.42, 0.35, 0.26) * 0.24 * max(sun_elev + 0.20, 0.08);
    let ambient = mix(ground_bounce, sky_bounce, hemi) * ao;

    // GGX Specular + Metallic Clearcoat Reflections (for vehicles & glass)
    let h = normalize(sun_dir + eye_dir);
    let ndh = max(dot(n, h), 0.0);
    let ndv = max(dot(n, eye_dir), 0.001);
    let a = rough * rough;
    let a2 = a * a;
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let d_ggx = a2 / (3.14159265 * denom * denom + 1e-5);
    let fresnel_schlick = mix(vec3f(0.04), base, metal);
    let f_term = fresnel_schlick + (1.0 - fresnel_schlick) * pow(1.0 - ndv, 5.0);
    let direct_spec = d_ggx * f_term * 0.25 * ndl * shadow;

    let refl_dir = reflect(-eye_dir, n);
    let env_refl = sample_env_sky(refl_dir) * f_term * (1.0 - rough * 0.85) * 0.72 * ao;
    let clearcoat = model.surface.z;
    let coat_fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    let coat_spec = pow(ndh, 140.0) * clearcoat * ndl * shadow * 0.45 * irradiance;
    let coat_env = sample_env_sky(refl_dir) * clearcoat * coat_fresnel * 0.65;

    let emissive = base * model.maps.w;
    var lit = base * (ambient + irradiance * ndl * shadow * (1.0 - metal * 0.82))
        + irradiance * direct_spec + env_refl + coat_spec + coat_env + emissive;

    // Aerial Perspective Distance Blend
    let fog = 1.0 - exp(-view_dist * mix(0.000038, 0.00032, scene.weather.y));
    let fog_col = sample_env_sky(normalize(-eye_dir));
    lit = mix(lit, fog_col, fog * 0.90);

    // RG16Float Screen-Space Velocity for TAA
    let curr_uv = vec2f(p.curr_clip.x / max(p.curr_clip.w, 1e-5) * 0.5 + 0.5, 0.5 - p.curr_clip.y / max(p.curr_clip.w, 1e-5) * 0.5);
    let prev_uv = vec2f(p.prev_clip.x / max(p.prev_clip.w, 1e-5) * 0.5 + 0.5, 0.5 - p.prev_clip.y / max(p.prev_clip.w, 1e-5) * 0.5);
    let velocity = clamp(curr_uv - prev_uv, vec2f(-0.5), vec2f(0.5));

    return FragOut(vec4f(max(lit, vec3f(0.0)), 1.0), velocity);
}
