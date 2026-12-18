// GTA 6 Sun-Drenched "200x Color Pop" Grade: AgX Punchy + S-Curve Contrast + Selective Vibrance + Clamped Clarity + Strict Single-Pass sRGB

override gamma_encode: bool = false;

struct GradeParams {
    texel_size: vec2f,
    exposure: f32,          // 1.55 base
    contrast: f32,          // 1.35
    vibrance: f32,          // 1.52
    saturation: f32,        // 1.30
    pop_enabled: f32,       // 1.0 = GTA 6 Ultra Contrast 200x Pop ON
    _pad: f32,
}

@group(0) @binding(0) var<uniform> params: GradeParams;
@group(0) @binding(1) var hdr: texture_2d<f32>;
@group(0) @binding(2) var bloom_tex: texture_2d<f32>;
@group(0) @binding(3) var rays_tex: texture_2d<f32>;
@group(0) @binding(4) var<storage, read> auto_exp: array<f32>;
@group(0) @binding(5) var linear_clamp: sampler;

struct GradeOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn vertex(@builtin(vertex_index) id: u32) -> GradeOut {
    let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[id];
    return GradeOut(vec4f(p, 0.0, 1.0), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}

fn agx_punchy(color: vec3f) -> vec3f {
    let m1 = mat3x3<f32>(
        vec3f(0.842479, 0.042328, 0.042376),
        vec3f(0.078434, 0.878469, 0.078434),
        vec3f(0.079224, 0.079166, 0.879143)
    );
    var v = max(m1 * color, vec3f(1e-6));
    v = clamp((log2(v) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
    let v2 = v * v;
    let v4 = v2 * v2;
    v = 15.5 * v4 * v2 - 40.14 * v4 * v + 31.96 * v4 - 6.868 * v2 * v + 0.4298 * v2 + 0.1191 * v - 0.00232;
    let m2 = mat3x3<f32>(
        vec3f(1.196879, -0.052897, -0.052972),
        vec3f(-0.098021, 1.151903, -0.098043),
        vec3f(-0.099030, -0.098961, 1.151074)
    );
    return clamp(m2 * v, vec3f(0.0), vec3f(1.0));
}

fn aces_filmic(x: vec3f) -> vec3f {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

@fragment
fn fragment(in: GradeOut) -> @location(0) vec4f {
    let hdr_center = max(textureSampleLevel(hdr, linear_clamp, in.uv, 0.0).rgb, vec3f(0.0));
    let bloom = max(textureSampleLevel(bloom_tex, linear_clamp, in.uv, 0.0).rgb, vec3f(0.0));
    let rays = max(textureSampleLevel(rays_tex, linear_clamp, in.uv, 0.0).rgb, vec3f(0.0));

    // Tight-radius clamped local clarity (1.25 texels, clamped +-0.07 to eliminate white silhouette halos)
    let blur = (
        textureSampleLevel(hdr, linear_clamp, in.uv + vec2f(params.texel_size.x * 1.25, 0.0), 0.0).rgb +
        textureSampleLevel(hdr, linear_clamp, in.uv - vec2f(params.texel_size.x * 1.25, 0.0), 0.0).rgb +
        textureSampleLevel(hdr, linear_clamp, in.uv + vec2f(0.0, params.texel_size.y * 1.25), 0.0).rgb +
        textureSampleLevel(hdr, linear_clamp, in.uv - vec2f(0.0, params.texel_size.y * 1.25), 0.0).rgb
    ) * 0.25;
    let detail_delta = clamp(hdr_center - blur, vec3f(-0.07), vec3f(0.07)) * select(0.0, 0.45, params.pop_enabled > 0.5);

    let ev = clamp(auto_exp[0], 0.8, 1.8);
    let exp_scale = select(1.15, params.exposure * (ev / 1.25), params.pop_enabled > 0.5);
    let source = max(hdr_center + detail_delta + bloom + rays, vec3f(0.0)) * exp_scale;

    var mapped = mix(aces_filmic(source), agx_punchy(source), select(0.0, 0.82, params.pop_enabled > 0.5));

    if (params.pop_enabled > 0.5) {
        // Filmic S-Curve Contrast with crisp black-point toe (0.018)
        let toe = 0.018;
        mapped = max(mapped - toe, vec3f(0.0)) / (1.0 - toe);
        let s_curve = mapped * mapped * (3.0 - 2.0 * mapped);
        mapped = clamp(mix(mapped, s_curve, clamp(params.contrast - 1.0, 0.0, 0.65)), vec3f(0.0), vec3f(1.0));

        // Luma-Preserving Selective Hue Vibrance (tropical teal, emerald grass, azure sky pop while protecting whites)
        let luma = dot(mapped, vec3f(0.2126, 0.7152, 0.0722));
        let max_c = max(mapped.r, max(mapped.g, mapped.b));
        let min_c = min(mapped.r, min(mapped.g, mapped.b));
        let sat_cur = max_c - min_c;
        let vib_boost = (1.0 - sat_cur) * (params.vibrance - 1.0);
        let total_sat = params.saturation + vib_boost;
        mapped = clamp(mix(vec3f(luma), mapped, total_sat), vec3f(0.0), vec3f(1.0));
    } else {
        let luma = dot(mapped, vec3f(0.2126, 0.7152, 0.0722));
        mapped = clamp(mix(vec3f(luma), mapped, 1.12), vec3f(0.0), vec3f(1.0));
    }

    let srgb = select(12.92 * mapped, 1.055 * pow(mapped, vec3f(1.0 / 2.4)) - 0.055, mapped > vec3f(0.0031308));
    return vec4f(select(mapped, srgb, gamma_encode), 1.0);
}
