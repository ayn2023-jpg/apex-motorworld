// 0.25x Volumetric Crepuscular God Rays Post-Pass

struct RayParams {
    sun_screen_xy: vec2f,
    density: f32,
    weight: f32,
    decay: f32,
    exposure: f32,
    sun_visible: f32,
    _pad: f32,
}

@group(0) @binding(0) var<uniform> params: RayParams;
@group(0) @binding(1) var depth_tex: texture_depth_2d;
@group(0) @binding(2) var linear_clamp: sampler;

struct RayOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn vertex(@builtin(vertex_index) id: u32) -> RayOut {
    let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[id];
    return RayOut(vec4f(p, 0.0, 1.0), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}

@fragment
fn shade(in: RayOut) -> @location(0) vec4f {
    if (params.sun_visible <= 0.01) { return vec4f(0.0); }
    let dims = vec2f(textureDimensions(depth_tex));
    let samples = 24;
    var uv = in.uv;
    let delta = (uv - params.sun_screen_xy) * (params.density / f32(samples));
    var illumination_decay = 1.0;
    var accum = 0.0;

    for (var i = 0; i < samples; i++) {
        uv -= delta;
        let suv = clamp(uv, vec2f(0.0), vec2f(0.9999));
        let coord = clamp(vec2i(suv * dims), vec2i(0), vec2i(dims) - vec2i(1));
        let d = textureLoad(depth_tex, coord, 0);
        let sky_mask = select(0.0, 1.0, d >= 0.9999);
        accum += sky_mask * illumination_decay * params.weight;
        illumination_decay *= params.decay;
    }
    let rays = vec3f(1.0, 0.88, 0.68) * accum * params.exposure * params.sun_visible;
    return vec4f(rays, 1.0);
}
