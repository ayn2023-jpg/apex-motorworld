// GPU Compute Grass Frustum & Vegetation Exclusion Mask Culler (draw_indexed_indirect)

struct GrassCullParams {
    view_proj: mat4x4<f32>,
    eye: vec4f,             // xyz = eye, w = max_dist (85m balanced, 200m 4K Ultra)
    mask_bounds: vec4f,     // xy = local min_xz (0,0), zw = inv_size (1.0 / tile_size)
    chunk_offset: vec4f,    // xy = chunk_origin.xz - floating_origin.xz, zw = unused
    grid_info: vec4u,       // x = grid_dim, y = index_count_per_blade, z = total_candidates, w = ultra_mode
}

struct GrassBlade {
    pos_xz: vec2f,
    ground_y: f32,
    height_scale: f32,
    yaw_and_clump: vec2f,
    tint_rgb_packed: f32,
    lawn_flag: f32,
}

struct IndirectArgs {
    index_count: u32,
    instance_count: atomic<u32>,
    first_index: u32,
    base_vertex: i32,
    first_instance: u32,
}

@group(0) @binding(0) var<uniform> params: GrassCullParams;
@group(0) @binding(1) var exclusion_mask: texture_2d<f32>;
@group(0) @binding(2) var linear_clamp: sampler;
@group(0) @binding(3) var<storage, read> candidates: array<GrassBlade>;
@group(0) @binding(4) var<storage, read_write> visible_blades: array<GrassBlade>;
@group(0) @binding(5) var<storage, read_write> indirect: IndirectArgs;

@compute @workgroup_size(64, 1, 1)
fn cull_grass(@builtin(global_invocation_id) gid: vec3u) {
    let idx = gid.x;
    if (idx >= params.grid_info.z) { return; }

    var blade = candidates[idx];
    if (blade.pos_xz.x != blade.pos_xz.x || blade.pos_xz.y != blade.pos_xz.y || abs(blade.ground_y) > 50000.0) { return; }

    let world_xz = blade.pos_xz + params.chunk_offset.xy;
    let dist = length(vec3f(world_xz.x, blade.ground_y, world_xz.y) - params.eye.xyz);
    if (dist > params.eye.w) { return; }

    // Vegetation Exclusion Mask (roads, runways, taxiways, sidewalks, buildings, water)
    let mask_uv = clamp((blade.pos_xz - params.mask_bounds.xy) * params.mask_bounds.zw, vec2f(0.0), vec2f(1.0));
    let mask_val = textureSampleLevel(exclusion_mask, linear_clamp, mask_uv, 0.0).r;
    if (mask_val > 0.35) { return; }

    // Frustum check with conservative margin
    let clip = params.view_proj * vec4f(world_xz.x, blade.ground_y + 0.5, world_xz.y, 1.0);
    if (clip.w <= 0.1) { return; }
    let ndc = clip.xyz / clip.w;
    if (abs(ndc.x) > 1.15 || abs(ndc.y) > 1.25 || ndc.z < -0.1 || ndc.z > 1.05) { return; }

    blade.pos_xz = world_xz;
    let slot = atomicAdd(&indirect.instance_count, 1u);
    visible_blades[slot] = blade;
}
