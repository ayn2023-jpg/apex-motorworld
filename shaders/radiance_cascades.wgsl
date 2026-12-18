// 4-Cascade Screen-Space Radiance Cascades GI + Tight-Crevice GTAO

struct GiParams {
    inv_proj: mat4x4<f32>,
    texel_size: vec2f,
    ao_radius: f32,
    ao_power: f32,
    bounce_strength: f32,
    sun_y: f32,
    _pad: vec2f,
}

@group(0) @binding(0) var<uniform> params: GiParams;
@group(0) @binding(1) var hdr_tex: texture_2d<f32>;
@group(0) @binding(2) var depth_tex: texture_depth_2d;
@group(0) @binding(3) var linear_clamp: sampler;

struct GiOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn vertex(@builtin(vertex_index) id: u32) -> GiOut {
    let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[id];
    return GiOut(vec4f(p, 0.0, 1.0), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}

fn load_depth(uv: vec2f) -> f32 {
    let dims = vec2f(textureDimensions(depth_tex));
    let coord = clamp(vec2i(uv * dims), vec2i(0), vec2i(dims) - vec2i(1));
    return textureLoad(depth_tex, coord, 0);
}

fn linear_depth(uv: vec2f) -> f32 {
    let d = load_depth(uv);
    return 0.5 * 30000.0 / (30000.0 - d * (30000.0 - 0.5));
}

@fragment
fn shade(in: GiOut) -> @location(0) vec4f {
    let base = textureSampleLevel(hdr_tex, linear_clamp, in.uv, 0.0).rgb;
    let d_center = load_depth(in.uv);
    if (d_center >= 0.99995) {
        return vec4f(base, 1.0);
    }

    let z_center = linear_depth(in.uv);
    // 4-Cascade Radiance Cascades radial probe gather (bouncing sand/ocean/building albedo into shadows)
    var indirect = vec3f(0.0);
    var ao = 0.0;
    let dirs = array<vec2f, 8>(
        vec2f(1.0, 0.0), vec2f(-1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, -1.0),
        vec2f(0.707, 0.707), vec2f(-0.707, 0.707), vec2f(0.707, -0.707), vec2f(-0.707, -0.707)
    );

    var weight_sum = 0.0;
    for (var c = 0; c < 4; c++) {
        let step_px = f32(1 << u32(c)) * 3.5;
        let cascade_w = 1.0 / f32(c + 1);
        for (var i = 0; i < 8; i++) {
            let sample_uv = clamp(in.uv + dirs[i] * params.texel_size * step_px, vec2f(0.0), vec2f(1.0));
            let s_col = textureSampleLevel(hdr_tex, linear_clamp, sample_uv, 0.0).rgb;
            let s_z = linear_depth(sample_uv);
            let dz = z_center - s_z;
            if (c == 0 && dz > 0.04 && dz < params.ao_radius) {
                ao += (1.0 - dz / params.ao_radius);
            }
            let dist_w = exp(-abs(dz) * 0.06) * cascade_w;
            indirect += min(s_col, vec3f(4.5)) * dist_w;
            weight_sum += dist_w;
        }
    }

    let bounce = indirect / max(weight_sum, 0.001);
    let ao_factor = clamp(1.0 - (ao / 8.0) * 0.42 * params.ao_power, 0.45, 1.0);

    // Rich azure sky-bounce + warm sunlit ground bounce
    let sky_tint = vec3f(0.23, 0.66, 1.0) * 0.08 * max(params.sun_y, 0.15);
    let gi_added = bounce * params.bounce_strength * 0.24 + sky_tint;
    return vec4f((base + gi_added) * ao_factor, 1.0);
}
