// Height-Based Anvil Volumetric Clouds with Blue Noise Jitter + Frostbite 4-Octave Multi-Scattering

struct CloudParams {
    inv_view_proj: mat4x4<f32>,
    eye: vec4f,         // xyz = eye, w = time
    sun: vec4f,         // xyz = sun dir, w = intensity
    weather: vec4f,     // x = wind, y = cloud_coverage, z = frame_index, w = ultra_mode
}

@group(0) @binding(0) var<uniform> params: CloudParams;
@group(0) @binding(1) var prev_clouds: texture_2d<f32>;
@group(0) @binding(2) var linear_clamp: sampler;

struct CloudOut {
    @builtin(position) pos: vec4f,
    @location(0) ndc: vec2f,
}

@vertex
fn vertex(@builtin(vertex_index) id: u32) -> CloudOut {
    let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[id];
    return CloudOut(vec4f(p, 0.0, 1.0), p);
}

fn hash3(p: vec3f) -> f32 {
    let q = fract(p * 0.1031);
    let r = q + dot(q, q.yzx + 33.33);
    return fract((r.x + r.y) * r.z);
}

fn value_noise3(p: vec3f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let n000 = hash3(i + vec3f(0.0, 0.0, 0.0));
    let n100 = hash3(i + vec3f(1.0, 0.0, 0.0));
    let n010 = hash3(i + vec3f(0.0, 1.0, 0.0));
    let n110 = hash3(i + vec3f(1.0, 1.0, 0.0));
    let n001 = hash3(i + vec3f(0.0, 0.0, 1.0));
    let n101 = hash3(i + vec3f(1.0, 0.0, 1.0));
    let n011 = hash3(i + vec3f(0.0, 1.0, 1.0));
    let n111 = hash3(i + vec3f(1.0, 1.0, 1.0));
    let nx00 = mix(n000, n100, u.x);
    let nx10 = mix(n010, n110, u.x);
    let nx01 = mix(n001, n101, u.x);
    let nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

fn perlin_worley(p: vec3f) -> f32 {
    var f = 0.0;
    f += 0.55 * value_noise3(p);
    f += 0.28 * value_noise3(p * 2.07);
    f += 0.17 * value_noise3(p * 4.19);
    return f;
}

fn cloud_density(pos: vec3f) -> f32 {
    let base_alt = 1250.0;
    let top_alt = 3650.0;
    let h = clamp((pos.y - base_alt) / (top_alt - base_alt), 0.0, 1.0);
    if (h <= 0.0 || h >= 1.0) { return 0.0; }

    // Flat anvil bottom + billowing anvil top gradient
    let height_grad = smoothstep(0.0, 0.12, h) * smoothstep(1.0, 0.72, h);
    let wind_offset = vec3f(params.eye.w * (3.5 + params.weather.x * 0.4), 0.0, params.eye.w * 1.4);
    let sample_pos = (pos + wind_offset) * 0.00048;

    let shape = perlin_worley(sample_pos);
    let coverage = clamp(params.weather.y * 0.65 + 0.32, 0.15, 0.92);
    var d = smoothstep(1.0 - coverage, 1.0 - coverage * 0.35, shape) * height_grad;

    // Worley curl edge erosion
    if (d > 0.01) {
        let erode = value_noise3(sample_pos * 5.2 + vec3f(0.0, h * 2.0, 0.0));
        d = max(0.0, d - erode * 0.28 * (1.0 - h * 0.3));
    }
    return d * 0.065;
}

fn hg(cos_theta: f32, g: f32) -> f32 {
    let g2 = g * g;
    return (1.0 - g2) / (12.56637 * pow(max(1.0 + g2 - 2.0 * g * cos_theta, 0.001), 1.5));
}

fn blue_noise_jitter(px: vec2f) -> f32 {
    let golden = 1.61803398875;
    let base = fract(52.9829189 * fract(dot(px, vec2f(0.06711056, 0.00583715))));
    return fract(base + params.weather.z * golden);
}

@fragment
fn shade(in: CloudOut) -> @location(0) vec4f {
    let far_world = params.inv_view_proj * vec4f(in.ndc, 0.9999, 1.0);
    let ray = normalize(far_world.xyz / far_world.w - params.eye.xyz);
    if (ray.y < -0.02) { return vec4f(0.0, 0.0, 0.0, 1.0); }

    let t_min = max(0.0, (1250.0 - params.eye.y) / max(ray.y, 0.03));
    let t_max = min(22000.0, (3650.0 - params.eye.y) / max(ray.y, 0.03));
    if (t_max <= t_min) { return vec4f(0.0, 0.0, 0.0, 1.0); }

    let steps = select(24, 42, params.weather.w > 0.5);
    let step_len = (t_max - t_min) / f32(steps);
    let jitter = blue_noise_jitter(in.pos.xy);
    var t = t_min + jitter * step_len;

    let sun_dir = normalize(params.sun.xyz);
    let mu = dot(ray, sun_dir);
    let phase = mix(hg(mu, -0.25), hg(mu, 0.72), 0.68);
    let sun_col = mix(vec3f(1.0, 0.62, 0.28), vec3f(1.0, 0.96, 0.88), smoothstep(0.02, 0.45, sun_dir.y)) * params.sun.w * 0.42;
    let amb_col = vec3f(0.32, 0.52, 0.82) * max(0.18, sun_dir.y + 0.25);

    var transmittance = 1.0;
    var accum = vec3f(0.0);

    for (var i = 0; i < steps; i++) {
        if (transmittance < 0.02) { break; }
        let p = params.eye.xyz + ray * t;
        let near_fade = smoothstep(0.0, 45.0, t);
        let dens = cloud_density(p) * near_fade;
        if (dens > 0.0005) {
            // 4-octave Frostbite multi-scattering + Beer-Powder self-shadow
            let light_dens = cloud_density(p + sun_dir * 95.0) * 140.0 + cloud_density(p + sun_dir * 280.0) * 240.0;
            var multi_scatter = vec3f(0.0);
            var atten = 1.0;
            var contrib = 1.0;
            for (var oct = 0; oct < 4; oct++) {
                let beer = exp(-light_dens * atten);
                let powder = 1.0 - exp(-light_dens * 2.0 * atten);
                multi_scatter += sun_col * beer * mix(1.0, powder, 0.45) * contrib * phase;
                atten *= 0.45;
                contrib *= 0.55;
            }
            let sample_col = multi_scatter + amb_col * 0.48;
            let step_trans = exp(-dens * step_len);
            accum += transmittance * (sample_col * (1.0 - step_trans));
            transmittance *= step_trans;
        }
        t += step_len;
    }

    // Temporal reprojection blend with previous cloud frame
    let uv = vec2f(in.ndc.x * 0.5 + 0.5, 0.5 - in.ndc.y * 0.5);
    let prev = textureSampleLevel(prev_clouds, linear_clamp, uv, 0.0);
    let current = vec4f(accum, transmittance);
    return mix(prev, current, 0.35);
}

@fragment
fn composite_clouds(in: CloudOut) -> @location(0) vec4f {
    let uv = vec2f(in.ndc.x * 0.5 + 0.5, 0.5 - in.ndc.y * 0.5);
    return textureSampleLevel(prev_clouds, linear_clamp, uv, 0.0);
}
