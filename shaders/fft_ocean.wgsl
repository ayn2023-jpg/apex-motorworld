// 4-Cascade JONSWAP FFT Ocean Compute Shader (spectrum + dispersion + butterfly FFT + normal/jacobian)

struct OceanParams {
    cascade_size: f32,      // Patch world length in meters (250, 65, 14, 1.8)
    resolution: u32,        // 256 or 512
    wind_speed: f32,        // 0..30 m/s
    wind_dir_x: f32,
    wind_dir_z: f32,
    choppiness: f32,
    time: f32,
    swell_morph: f32,       // 0.0 calm lake <-> 1.0 stormy ocean
    cascade_index: u32,
    step_index: u32,
    horizontal_pass: u32,
    _pad: u32,
}

@group(0) @binding(0) var<uniform> params: OceanParams;
@group(0) @binding(1) var h0_tex: texture_2d<f32>;
@group(0) @binding(2) var ping_tex: texture_2d<f32>;
@group(0) @binding(3) var pong_tex: texture_storage_2d<rgba32float, write>;
@group(0) @binding(4) var disp_out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var grad_out: texture_storage_2d<rgba16float, write>;

const PI: f32 = 3.14159265359;
const G: f32 = 9.81;

fn hash2(p: vec2u) -> vec2f {
    var q = vec2u(p.x * 1597334677u ^ p.y * 3812015801u, p.y * 2798796415u ^ p.x * 1979697957u);
    q = (q ^ (q >> vec2u(15u))) * vec2u(2246822519u, 3266489917u);
    return vec2f(f32(q.x & 0x00ffffffu), f32(q.y & 0x00ffffffu)) / 16777216.0;
}

fn gaussian(p: vec2u) -> vec2f {
    let u = max(hash2(p), vec2f(1e-5));
    let r = sqrt(-2.0 * log(u.x));
    let theta = 2.0 * PI * u.y;
    return vec2f(r * cos(theta), r * sin(theta));
}

fn jonswap_alpha(wind: f32, fetch: f32) -> f32 {
    return 0.076 * pow(wind * wind / (fetch * G), 0.22);
}

fn jonswap_spectrum(k_vec: vec2f, wind: f32, wind_dir: vec2f) -> f32 {
    let k = length(k_vec);
    if (k < 0.0001) { return 0.0; }
    let omega = sqrt(G * k);
    let fetch = mix(12000.0, 280000.0, params.swell_morph);
    let omega_p = 22.0 * pow(G * G / max(wind * fetch, 1.0), 0.333333);
    let sigma = select(0.09, 0.07, omega <= omega_p);
    let r = exp(-pow(omega - omega_p, 2.0) / (2.0 * sigma * sigma * omega_p * omega_p));
    let gamma_j = mix(1.4, 3.3, params.swell_morph);
    let alpha = jonswap_alpha(max(wind, 0.5), fetch);
    let pm = (alpha * G * G / pow(omega, 5.0)) * exp(-1.25 * pow(omega_p / omega, 4.0));
    let s = pm * pow(gamma_j, r);

    let k_hat = k_vec / k;
    let cos_theta = max(dot(k_hat, wind_dir), 0.0);
    let directional = pow(cos_theta, mix(4.0, 1.5, params.swell_morph)) * (0.25 + 0.75 * abs(dot(k_hat, wind_dir)));
    let small_cap = exp(-k * k * 0.00015);
    return s * directional * small_cap * (0.04 + 0.96 * params.swell_morph);
}

fn cmul(a: vec2f, b: vec2f) -> vec2f {
    return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

@compute @workgroup_size(16, 16, 1)
fn init_spectrum(@builtin(global_invocation_id) gid: vec3u) {
    if (gid.x >= params.resolution || gid.y >= params.resolution) { return; }
    let n = f32(params.resolution);
    let half_n = n * 0.5;
    let nx = f32(gid.x) - half_n;
    let nz = f32(gid.y) - half_n;
    let k_vec = vec2f(nx, nz) * (2.0 * PI / max(params.cascade_size, 0.1));
    let wind_dir = normalize(vec2f(params.wind_dir_x, params.wind_dir_z));
    let dk = 2.0 * PI / max(params.cascade_size, 0.1);
    let amp = sqrt(max(jonswap_spectrum(k_vec, params.wind_speed, wind_dir), 0.0) * 0.5) * dk;
    let amp_neg = sqrt(max(jonswap_spectrum(-k_vec, params.wind_speed, wind_dir), 0.0) * 0.5) * dk;
    let g1 = gaussian(gid.xy + vec2u(params.cascade_index * 131u, 17u));
    let g2 = gaussian(gid.xy + vec2u(params.cascade_index * 257u, 93u));
    textureStore(pong_tex, gid.xy, vec4f(g1 * amp, g2 * amp_neg));
}

@compute @workgroup_size(16, 16, 1)
fn time_evolve(@builtin(global_invocation_id) gid: vec3u) {
    if (gid.x >= params.resolution || gid.y >= params.resolution) { return; }
    let n = f32(params.resolution);
    let nx = f32(gid.x) - n * 0.5;
    let nz = f32(gid.y) - n * 0.5;
    let k_vec = vec2f(nx, nz) * (2.0 * PI / max(params.cascade_size, 0.1));
    let k = max(length(k_vec), 1e-4);
    let omega = sqrt(G * k);
    let phase = omega * params.time;
    let rot = vec2f(cos(phase), sin(phase));
    let rot_conj = vec2f(rot.x, -rot.y);

    let h0 = textureLoad(h0_tex, gid.xy, 0);
    let h_pos = cmul(h0.xy, rot);
    let h_neg = cmul(vec2f(h0.z, -h0.w), rot_conj);
    let h_t = h_pos + h_neg;

    // Pack vertical height in xy, horizontal choppiness (-i * k_x / k * h_t) in zw
    let kx_norm = k_vec.x / k;
    let kz_norm = k_vec.y / k;
    let dx_t = vec2f(h_t.y * kx_norm, -h_t.x * kx_norm);
    let dz_t = vec2f(h_t.y * kz_norm, -h_t.x * kz_norm);
    textureStore(pong_tex, gid.xy, vec4f(h_t, dx_t.x - dz_t.y, dx_t.y + dz_t.x));
}

@compute @workgroup_size(16, 16, 1)
fn fft_butterfly(@builtin(global_invocation_id) gid: vec3u) {
    if (gid.x >= params.resolution || gid.y >= params.resolution) { return; }
    let n = params.resolution;
    let idx = select(gid.y, gid.x, params.horizontal_pass != 0u);
    let width = 1u << params.step_index;
    let block = width << 1u;
    let block_idx = idx / block;
    let pos_in_block = idx % block;
    let j = pos_in_block % width;
    let is_top = pos_in_block < width;

    let a_idx = block_idx * width + j;
    let b_idx = a_idx + (n >> 1u);

    let coord_a = select(vec2u(gid.x, a_idx), vec2u(a_idx, gid.y), params.horizontal_pass != 0u);
    let coord_b = select(vec2u(gid.x, b_idx), vec2u(b_idx, gid.y), params.horizontal_pass != 0u);
    let val_a = textureLoad(ping_tex, coord_a, 0);
    let val_b = textureLoad(ping_tex, coord_b, 0);

    let angle = 2.0 * PI * f32(j) / f32(block);
    let twiddle = vec2f(cos(angle), sin(angle));
    let sign = select(-1.0, 1.0, is_top);

    let out_xy = val_a.xy + sign * cmul(twiddle, val_b.xy);
    let out_zw = val_a.zw + sign * cmul(twiddle, val_b.zw);
    textureStore(pong_tex, gid.xy, vec4f(out_xy, out_zw));
}

@compute @workgroup_size(16, 16, 1)
fn assemble_ocean(@builtin(global_invocation_id) gid: vec3u) {
    if (gid.x >= params.resolution || gid.y >= params.resolution) { return; }
    let n = i32(params.resolution);
    let sign = select(1.0, -1.0, ((gid.x + gid.y) & 1u) != 0u);
    let scale = sign * (0.42 + 0.58 * params.swell_morph);
    let c = textureLoad(ping_tex, gid.xy, 0) * scale;

    let left = textureLoad(ping_tex, vec2u(u32((i32(gid.x) - 1 + n) % n), gid.y), 0) * scale;
    let right = textureLoad(ping_tex, vec2u(u32((i32(gid.x) + 1) % n), gid.y), 0) * scale;
    let down = textureLoad(ping_tex, vec2u(gid.x, u32((i32(gid.y) - 1 + n) % n)), 0) * scale;
    let up = textureLoad(ping_tex, vec2u(gid.x, u32((i32(gid.y) + 1) % n)), 0) * scale;

    let cell = max(params.cascade_size / f32(n), 0.005);
    let dh_dx = clamp((right.x - left.x) / (2.0 * cell), -2.5, 2.5);
    let dh_dz = clamp((up.x - down.x) / (2.0 * cell), -2.5, 2.5);
    let ddx_dx = (right.z - left.z) * params.choppiness / (2.0 * cell);
    let ddz_dz = (up.w - down.w) * params.choppiness / (2.0 * cell);
    let ddx_dz = (up.z - down.z) * params.choppiness / (2.0 * cell);
    let jacobian = clamp((1.0 + ddx_dx) * (1.0 + ddz_dz) - ddx_dz * ddx_dz, -0.5, 2.5);

    let disp = vec3f(
        clamp(c.z * params.choppiness, -4.0, 4.0),
        clamp(c.x, -4.5, 4.5),
        clamp(c.w * params.choppiness, -4.0, 4.0)
    );
    textureStore(disp_out, gid.xy, vec4f(disp, clamp(1.0 - jacobian, 0.0, 2.0)));
    textureStore(grad_out, gid.xy, vec4f(dh_dx, dh_dz, jacobian, clamp(c.x, -4.5, 4.5)));
}
