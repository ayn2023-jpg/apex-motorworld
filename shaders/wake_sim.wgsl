// 512x512 World-Space 2D Wave Equation Ping-Pong Wake & Rotor-Wash Compute Shader

struct WakeEmitter {
    pos_xz: vec2f,
    vel_xz: vec2f,
    radius: f32,
    strength: f32,
    foam: f32,
    _pad: f32,
}

struct WakeParams {
    world_center_xz: vec2f,
    prev_center_xz: vec2f,
    world_extent: f32,      // 160.0m x 160.0m sliding window
    dt: f32,
    damping: f32,
    emitter_count: u32,
}

@group(0) @binding(0) var<uniform> params: WakeParams;
@group(0) @binding(1) var<storage, read> emitters: array<WakeEmitter>;
@group(0) @binding(2) var wake_prev: texture_2d<f32>;
@group(0) @binding(3) var wake_curr: texture_2d<f32>;
@group(0) @binding(4) var wake_next: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(16, 16, 1)
fn simulate_wake(@builtin(global_invocation_id) gid: vec3u) {
    let dims = textureDimensions(wake_curr);
    if (gid.x >= dims.x || gid.y >= dims.y) { return; }

    let texel_size = params.world_extent / f32(dims.x);
    let shift = (params.world_center_xz - params.prev_center_xz) / texel_size;
    let src_coord = vec2i(round(vec2f(gid.xy) + shift));

    if (src_coord.x <= 1 || src_coord.y <= 1 || src_coord.x >= i32(dims.x) - 2 || src_coord.y >= i32(dims.y) - 2) {
        textureStore(wake_next, gid.xy, vec4f(0.0));
        return;
    }

    let c = textureLoad(wake_curr, src_coord, 0);
    let p = textureLoad(wake_prev, src_coord, 0);
    let l = textureLoad(wake_curr, src_coord + vec2i(-1, 0), 0).r;
    let r = textureLoad(wake_curr, src_coord + vec2i(1, 0), 0).r;
    let d = textureLoad(wake_curr, src_coord + vec2i(0, -1), 0).r;
    let u = textureLoad(wake_curr, src_coord + vec2i(0, 1), 0).r;

    let laplacian = (l + r + d + u - 4.0 * c.r);
    let wave_speed = 9.5;
    let c2dt2 = min(0.42, (wave_speed * params.dt / texel_size) * (wave_speed * params.dt / texel_size));
    var next_h = (2.0 * c.r - p.r + c2dt2 * laplacian) * params.damping;
    var foam = max(c.g * 0.985, 0.0);

    let uv = (vec2f(gid.xy) + 0.5) / vec2f(dims);
    let world_xz = params.world_center_xz + (uv - 0.5) * params.world_extent;

    for (var i: u32 = 0u; i < params.emitter_count; i++) {
        let e = emitters[i];
        let delta = world_xz - e.pos_xz;
        let dist = length(delta);
        if (dist < e.radius * 3.0) {
            let ring = exp(-pow((dist - e.radius * 0.85) / max(e.radius * 0.45, 0.25), 2.0));
            let core = exp(-(dist * dist) / max(e.radius * e.radius, 0.2));
            let speed = length(e.vel_xz);
            let dir = select(vec2f(0.0, 1.0), e.vel_xz / speed, speed > 0.2);
            let kelvin = max(0.0, dot(normalize(delta + vec2f(1e-4)), -dir));
            next_h -= (core * 0.65 + ring * (0.4 + 0.6 * kelvin)) * e.strength;
            foam = min(1.5, foam + (core * 0.5 + ring * 0.8) * e.foam);
        }
    }

    // Edge boundary fade
    let edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
    let border = smoothstep(0.0, 0.06, edge);
    textureStore(wake_next, gid.xy, vec4f(clamp(next_h * border, -1.8, 1.8), foam * border, 0.0, 0.0));
}
