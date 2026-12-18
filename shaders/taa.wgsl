// YCoCg Neighborhood-Clamped Temporal Anti-Aliasing (TAA)

struct TaaParams {
    texel_size: vec2f,
    blend_alpha: f32,
    _pad: f32,
}

@group(0) @binding(0) var<uniform> params: TaaParams;
@group(0) @binding(1) var current_tex: texture_2d<f32>;
@group(0) @binding(2) var history_tex: texture_2d<f32>;
@group(0) @binding(3) var velocity_tex: texture_2d<f32>;
@group(0) @binding(4) var linear_clamp: sampler;

struct TaaOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn vertex(@builtin(vertex_index) id: u32) -> TaaOut {
    let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[id];
    return TaaOut(vec4f(p, 0.0, 1.0), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}

fn rgb_to_ycocg(c: vec3f) -> vec3f {
    return vec3f(
        0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
        0.5 * c.r - 0.5 * c.b,
        -0.25 * c.r + 0.5 * c.g - 0.25 * c.b
    );
}

fn ycocg_to_rgb(c: vec3f) -> vec3f {
    return vec3f(
        c.x + c.y - c.z,
        c.x + c.z,
        c.x - c.y - c.z
    );
}

@fragment
fn shade(in: TaaOut) -> @location(0) vec4f {
    let vel = textureSampleLevel(velocity_tex, linear_clamp, in.uv, 0.0).xy;
    let prev_uv = in.uv - vel;

    let curr = textureSampleLevel(current_tex, linear_clamp, in.uv, 0.0).rgb;
    if (any(prev_uv < vec2f(0.0)) || any(prev_uv > vec2f(1.0))) {
        return vec4f(curr, 1.0);
    }

    var min_c = vec3f(1e9);
    var max_c = vec3f(-1e9);
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let s = textureSampleLevel(current_tex, linear_clamp, in.uv + vec2f(f32(x), f32(y)) * params.texel_size, 0.0).rgb;
            let yc = rgb_to_ycocg(s);
            min_c = min(min_c, yc);
            max_c = max(max_c, yc);
        }
    }

    let hist_rgb = textureSampleLevel(history_tex, linear_clamp, prev_uv, 0.0).rgb;
    let hist_clamped = ycocg_to_rgb(clamp(rgb_to_ycocg(hist_rgb), min_c, max_c));
    return vec4f(mix(hist_clamped, curr, params.blend_alpha), 1.0);
}
