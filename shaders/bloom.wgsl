// 6-Mip Call of Duty Dual-Filtering Bloom (Threshold = 1.35, Intensity = 0.28)

struct BloomParams {
    texel_size: vec2f,
    threshold: f32,
    intensity: f32,
}

@group(0) @binding(0) var<uniform> params: BloomParams;
@group(0) @binding(1) var src_tex: texture_2d<f32>;
@group(0) @binding(2) var linear_clamp: sampler;

struct BloomOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn vertex(@builtin(vertex_index) id: u32) -> BloomOut {
    let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[id];
    return BloomOut(vec4f(p, 0.0, 1.0), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}

fn prefilter(c: vec3f) -> vec3f {
    let br = max(c.r, max(c.g, c.b));
    let soft = max(br - params.threshold, 0.0);
    return c * (soft / max(br, 1e-4));
}

@fragment
fn downsample_prefilter(in: BloomOut) -> @location(0) vec4f {
    let d = params.texel_size;
    var sum = prefilter(textureSampleLevel(src_tex, linear_clamp, in.uv, 0.0).rgb) * 4.0;
    sum += prefilter(textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(-d.x, -d.y), 0.0).rgb);
    sum += prefilter(textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(d.x, -d.y), 0.0).rgb);
    sum += prefilter(textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(-d.x, d.y), 0.0).rgb);
    sum += prefilter(textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(d.x, d.y), 0.0).rgb);
    return vec4f(sum / 8.0, 1.0);
}

@fragment
fn downsample(in: BloomOut) -> @location(0) vec4f {
    let d = params.texel_size;
    var sum = textureSampleLevel(src_tex, linear_clamp, in.uv, 0.0).rgb * 4.0;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(-d.x, -d.y), 0.0).rgb;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(d.x, -d.y), 0.0).rgb;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(-d.x, d.y), 0.0).rgb;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(d.x, d.y), 0.0).rgb;
    return vec4f(sum / 8.0, 1.0);
}

@fragment
fn upsample(in: BloomOut) -> @location(0) vec4f {
    let d = params.texel_size;
    var sum = textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(-d.x * 2.0, 0.0), 0.0).rgb;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(-d.x, d.y), 0.0).rgb * 2.0;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(0.0, d.y * 2.0), 0.0).rgb;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(d.x, d.y), 0.0).rgb * 2.0;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(d.x * 2.0, 0.0), 0.0).rgb;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(d.x, -d.y), 0.0).rgb * 2.0;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(0.0, -d.y * 2.0), 0.0).rgb;
    sum += textureSampleLevel(src_tex, linear_clamp, in.uv + vec2f(-d.x, -d.y), 0.0).rgb * 2.0;
    return vec4f((sum / 12.0) * params.intensity, 1.0);
}
