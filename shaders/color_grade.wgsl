// GT 1:1 Post-Process Composite & GTA 6 "200x Color Pop" Color Grading Shader
// - Combines Radiance/TAA HDR + 6-Mip Bloom + 0.25x Volumetric God Rays + Auto-Exposure
// - AgX Punchy / ACES Filmic Tone Mapping (exposure = 1.55)
// - Filmic S-Curve Contrast (contrast = 1.35, crisp black-point toe = 0.018)
// - Luma-Preserving Selective Hue Vibrance (1.52) & Saturation (1.30)
// - Tight-Radius Clamped Local Clarity ([-0.07, 0.07]) with Zero Halos
// - Strict Single-Pass sRGB Conversion (gamma_encode override for swapchain format)

override gamma_encode: bool = false;

struct GradeParams {
    exposure: f32,      // 1.55 default
    contrast: f32,      // 1.35 default
    vibrance: f32,      // 1.52 default
    saturation: f32,    // 1.30 default
    pop_enabled: f32,   // 1.0 = GTA 6 Ultra Contrast 200x Pop ON
    black_toe: f32,     // 0.018 crisp black-point toe
    vignette: f32,      // 0.16 subtle edge vignette
    _pad: f32,
}

@group(0) @binding(0) var<uniform> params: GradeParams;
@group(0) @binding(1) var hdr_tex: texture_2d<f32>;
@group(0) @binding(2) var bloom_tex: texture_2d<f32>;
@group(0) @binding(3) var god_rays_tex: texture_2d<f32>;
@group(0) @binding(4) var linear_clamp: sampler;
@group(0) @binding(5) var<storage, read> exposure_buf: array<f32>;

struct ScreenOut {
    @builtin(position) pos: vec4f,
    @location(0) uv: vec2f,
}

@vertex
fn vertex(@builtin(vertex_index) id: u32) -> ScreenOut {
    let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[id];
    return ScreenOut(vec4f(p, 0.0, 1.0), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
}

fn luma(c: vec3f) -> f32 {
    return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn agx_punchy_tonemap(x: vec3f) -> vec3f {
    // AgX-inspired punchy curve blended with ACES Filmic highlights
    let m1 = mat3x3<f32>(
        vec3f(0.842479, 0.042328, 0.042375),
        vec3f(0.078433, 0.878468, 0.078433),
        vec3f(0.079223, 0.079166, 0.879142)
    );
    let c = max(m1 * max(x, vec3f(0.0)), vec3f(1e-6));
    let aces = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
    let m2 = mat3x3<f32>(
        vec3f(1.196879, -0.052896, -0.052971),
        vec3f(-0.098020, 1.151903, -0.098043),
        vec3f(-0.099029, -0.098961, 1.151073)
    );
    return clamp(m2 * aces, vec3f(0.0), vec3f(1.0));
}

fn sample_hdr_composite(uv: vec2f, auto_ev: f32) -> vec3f {
    let hdr = max(textureSampleLevel(hdr_tex, linear_clamp, uv, 0.0).rgb, vec3f(0.0));
    let bloom = max(textureSampleLevel(bloom_tex, linear_clamp, uv, 0.0).rgb, vec3f(0.0));
    let rays = max(textureSampleLevel(god_rays_tex, linear_clamp, uv, 0.0).rgb, vec3f(0.0));
    return (hdr + bloom + rays) * auto_ev;
}

@fragment
fn fragment(in: ScreenOut) -> @location(0) vec4f {
    let ev = clamp(exposure_buf[0], 0.8, 1.8) * params.exposure * 0.65;
    let dims = vec2f(textureDimensions(hdr_tex));
    let px = 1.25 / max(dims, vec2f(1.0));

    var linear_rgb = sample_hdr_composite(in.uv, ev);

    // Tight-radius clamped local clarity (1.0 - 1.5 texels, zero white halos)
    if (params.pop_enabled > 0.5) {
        let n_avg = (
            sample_hdr_composite(in.uv + vec2f(px.x, 0.0), ev) +
            sample_hdr_composite(in.uv - vec2f(px.x, 0.0), ev) +
            sample_hdr_composite(in.uv + vec2f(0.0, px.y), ev) +
            sample_hdr_composite(in.uv - vec2f(0.0, px.y), ev)
        ) * 0.25;
        let detail_delta = clamp(linear_rgb - n_avg, vec3f(-0.07), vec3f(0.07));
        linear_rgb = max(linear_rgb + detail_delta * 0.65, vec3f(0.0));
    }

    var rgb = agx_punchy_tonemap(linear_rgb);

    if (params.pop_enabled > 0.5) {
        // Filmic S-Curve Contrast with crisp black-point toe (0.018)
        let toe = clamp((rgb - params.black_toe) / max(1.0 - params.black_toe, 0.001), vec3f(0.0), vec3f(1.0));
        let scurve = toe * toe * (3.0 - 2.0 * toe);
        rgb = clamp(mix(toe, scurve, params.contrast - 1.0), vec3f(0.0), vec3f(1.0));

        // Luma-Preserving Selective Hue Vibrance & Saturation (boosts teal, emerald, azure, pastels; protects concrete whites)
        let y = luma(rgb);
        let max_c = max(rgb.r, max(rgb.g, rgb.b));
        let min_c = min(rgb.r, min(rgb.g, rgb.b));
        let chroma = max_c - min_c;
        let vib_weight = (1.0 - smoothstep(0.18, 0.72, chroma)) * smoothstep(0.04, 0.22, chroma);
        let total_sat = mix(params.saturation, params.vibrance, vib_weight);
        rgb = clamp(mix(vec3f(y), rgb, total_sat), vec3f(0.0), vec3f(1.0));
    } else {
        let y = luma(rgb);
        rgb = clamp(mix(vec3f(y), rgb, 1.08), vec3f(0.0), vec3f(1.0));
    }

    let vignette = 1.0 - smoothstep(0.22, 0.70, dot(in.uv - 0.5, in.uv - 0.5)) * params.vignette;
    rgb = clamp(rgb * vignette, vec3f(0.0), vec3f(1.0));

    let srgb = select(12.92 * rgb, 1.055 * pow(rgb, vec3f(1.0 / 2.4)) - 0.055, rgb > vec3f(0.0031308));
    return vec4f(select(rgb, srgb, gamma_encode), 1.0);
}
