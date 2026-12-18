// 256-Bin Compute Luminance Histogram & Clamped Auto-Exposure (EV 0.8 .. 1.8)

struct ExposureParams {
    min_log_lum: f32,
    inv_log_lum_range: f32,
    dt: f32,
    min_ev: f32,      // 0.8
    max_ev: f32,      // 1.8
    pixel_count: u32,
    _pad: vec2u,
}

@group(0) @binding(0) var<uniform> params: ExposureParams;
@group(0) @binding(1) var hdr_tex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> histogram: array<atomic<u32>, 256>;
@group(0) @binding(3) var<storage, read_write> exposure_out: array<f32>;

var<workgroup> local_hist: array<atomic<u32>, 256>;

@compute @workgroup_size(16, 16, 1)
fn build_histogram(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) lidx: u32) {
    atomicStore(&local_hist[lidx], 0u);
    workgroupBarrier();

    let dims = textureDimensions(hdr_tex);
    if (gid.x < dims.x && gid.y < dims.y) {
        let rgb = textureLoad(hdr_tex, gid.xy, 0).rgb;
        let luma = dot(rgb, vec3f(0.2126, 0.7152, 0.0722));
        var bin = 0u;
        if (luma > 0.005) {
            let log_l = clamp((log2(luma) - params.min_log_lum) * params.inv_log_lum_range, 0.0, 1.0);
            bin = u32(log_l * 254.0 + 1.0);
        }
        atomicAdd(&local_hist[bin], 1u);
    }
    workgroupBarrier();
    atomicAdd(&histogram[lidx], atomicLoad(&local_hist[lidx]));
}

@compute @workgroup_size(256, 1, 1)
fn average_exposure(@builtin(local_invocation_index) lidx: u32) {
    let count = atomicLoad(&histogram[lidx]);
    atomicStore(&histogram[lidx], 0u);
    let weighted = f32(count) * f32(lidx);
    atomicStore(&local_hist[lidx], u32(weighted));
    workgroupBarrier();

    if (lidx == 0u) {
        var total_weighted = 0.0;
        for (var i = 1u; i < 256u; i++) {
            total_weighted += f32(atomicLoad(&local_hist[i]));
        }
        let avg_bin = total_weighted / max(f32(params.pixel_count), 1.0);
        let avg_log_lum = (avg_bin / 254.0) / max(params.inv_log_lum_range, 0.001) + params.min_log_lum;
        let avg_lum = exp2(avg_log_lum);
        let target_ev = clamp(0.18 / max(avg_lum, 0.04), params.min_ev, params.max_ev);
        let prev_ev = select(1.25, exposure_out[0], exposure_out[0] > 0.05);
        exposure_out[0] = prev_ev + (target_ev - prev_ev) * (1.0 - exp(-params.dt * 2.4));
    }
}
