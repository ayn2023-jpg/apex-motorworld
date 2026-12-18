// Cubic-Bezier Procedural Grass Render Shader (5-segment Balanced / 7-segment 4K Ultra)
// Features wind gusts, vehicle/rotor-wash flattening, backlit SSS, dew glints, root-to-tip AO, and 15m horizon fade

struct GrassScene {
    view_proj: mat4x4<f32>,
    eye: vec4f,             // xyz = eye, w = time
    sun: vec4f,             // xyz = sun_dir, w = sun_intensity
    weather: vec4f,         // x = wind_speed, y = cloud_cov, z = max_dist, w = segments
    player_pos: vec4f,      // xyz = player/aircraft pos, w = wash_radius
}

struct GrassBlade {
    pos_xz: vec2f,
    ground_y: f32,
    height_scale: f32,
    yaw_and_clump: vec2f,
    tint_rgb_packed: f32,
    lawn_flag: f32,
}

@group(0) @binding(0) var<uniform> scene: GrassScene;
@group(0) @binding(1) var<storage, read> blades: array<GrassBlade>;

struct BladeOut {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) t_height: f32,
    @location(3) clump: f32,
    @location(4) dist: f32,
    @location(5) lawn: f32,
}

fn bezier_point(p0: vec3f, p1: vec3f, p2: vec3f, p3: vec3f, t: f32) -> vec3f {
    let u = 1.0 - t;
    return u * u * u * p0 + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * p3;
}

@vertex
fn vertex(@location(0) local_vt: vec2f, @builtin(instance_index) inst: u32) -> BladeOut {
    let b = blades[inst];
    let t = clamp(local_vt.y, 0.0, 1.0);
    let side = local_vt.x;

    let yaw = b.yaw_and_clump.x;
    let dir_xz = vec2f(cos(yaw), sin(yaw));
    let perp_xz = vec2f(-dir_xz.y, dir_xz.x);

    let dist = length(vec3f(b.pos_xz.x, b.ground_y, b.pos_xz.y) - scene.eye.xyz);
    let horizon_fade = 1.0 - smoothstep(scene.weather.z - 15.0, scene.weather.z, dist);
    let blade_h = select(0.52, 0.14, b.lawn_flag > 0.5) * b.height_scale * horizon_fade;
    let blade_w = select(0.032, 0.022, b.lawn_flag > 0.5) * (1.0 - t * 0.85);

    // Wind gust wave
    let wind_phase = scene.eye.w * (1.6 + scene.weather.x * 0.25) + dot(b.pos_xz, vec2f(0.18, 0.13));
    let wind_bend = (sin(wind_phase) * 0.5 + 0.5) * (0.12 + scene.weather.x * 0.022);

    // Vehicle / rotor-wash flattening
    let to_blade = b.pos_xz - scene.player_pos.xz;
    let p_dist = length(to_blade);
    let wash = 1.0 - smoothstep(0.6, max(scene.player_pos.w, 2.5), p_dist);
    let wash_dir = select(dir_xz, normalize(to_blade + vec2f(1e-4)), p_dist > 0.05);

    let p0 = vec3f(0.0, 0.0, 0.0);
    let p1 = vec3f(dir_xz.x * blade_h * 0.18, blade_h * 0.42, dir_xz.y * blade_h * 0.18);
    let bend_vec = dir_xz * (blade_h * 0.45 + wind_bend) + wash_dir * (wash * blade_h * 0.95);
    let p2 = vec3f(bend_vec.x * 0.72, blade_h * (0.78 - wash * 0.55), bend_vec.y * 0.72);
    let p3 = vec3f(bend_vec.x, blade_h * (1.0 - wash * 0.78), bend_vec.y);

    let spine = bezier_point(p0, p1, p2, p3, t);
    let world_base = vec3f(b.pos_xz.x, b.ground_y, b.pos_xz.y);
    let world = world_base + spine + vec3f(perp_xz.x, 0.0, perp_xz.y) * (side * blade_w);
    let n = normalize(vec3f(-dir_xz.x * 0.3, 0.92, -dir_xz.y * 0.3));

    return BladeOut(scene.view_proj * vec4f(world, 1.0), world, n, t, b.yaw_and_clump.y, dist, b.lawn_flag);
}

@fragment
fn shade(in: BladeOut) -> @location(0) vec4f {
    let root_ao = mix(0.28, 1.0, in.t_height);
    let lawn_col = mix(vec3f(0.11, 0.36, 0.07), vec3f(0.32, 0.64, 0.16), in.t_height);
    let meadow_col = mix(vec3f(0.14, 0.30, 0.06), vec3f(0.46, 0.62, 0.19), in.t_height);
    var base = mix(meadow_col, lawn_col, in.lawn) * (0.85 + 0.30 * in.clump);

    let eye_dir = normalize(scene.eye.xyz - in.world);
    let sun_dir = normalize(scene.sun.xyz);
    let ndl = max(dot(in.normal, sun_dir), 0.15);

    // Backlit subsurface scattering + specular dew glint
    let back_sss = pow(max(dot(-eye_dir, sun_dir), 0.0), 3.0) * (0.35 + 0.65 * in.t_height);
    let sss = vec3f(0.38, 0.72, 0.12) * back_sss * scene.sun.w * 0.30;

    let half_v = normalize(sun_dir + eye_dir);
    let dew = pow(max(dot(in.normal, half_v), 0.0), 48.0) * in.t_height * scene.sun.w * 0.14;

    let sky_amb = vec3f(0.22, 0.52, 0.88) * 0.42;
    let sun_col = vec3f(1.0, 0.94, 0.82) * scene.sun.w * 0.48;
    let lit = base * (sky_amb + sun_col * ndl) * root_ao + sss + vec3f(dew);
    return vec4f(lit, 1.0);
}
