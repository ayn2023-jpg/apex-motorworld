struct Scene {
    view_proj: mat4x4<f32>,
    inv_view_proj: mat4x4<f32>,
    eye: vec4f,
    sun: vec4f,
    weather: vec4f,
}
struct Model {
    transform: mat4x4<f32>,
    tint: vec4f,
    surface: vec4f,
    maps: vec4f,
}
@group(0) @binding(0) var<uniform> scene: Scene;
@group(1) @binding(0) var<uniform> model: Model;
@group(1) @binding(1) var repeat_sampler: sampler;
@group(1) @binding(2) var albedo: texture_2d<f32>;
@group(1) @binding(3) var normals: texture_2d<f32>;
@group(1) @binding(4) var orm: texture_2d<f32>;

fn sky(direction: vec3f) -> vec3f {
    let elevation = max(direction.y, 0.0);
    let horizon = pow(1.0 - elevation, 4.0);
    let clear = mix(vec3f(0.06,0.30,0.80), vec3f(0.68,0.83,1.0), horizon);
    let sun_amount = max(dot(direction, scene.sun.xyz), 0.0);
    let disc = smoothstep(0.99972, 0.99990, sun_amount);
    let dusk = 1.0 - smoothstep(0.02,0.33,scene.sun.y);
    let tint = mix(clear, clear * 0.23 + vec3f(0.61,0.22,0.04) * horizon, dusk);
    return mix(tint, vec3f(0.36,0.43,0.51), scene.weather.y * 0.75)
        + vec3f(1.0,0.72,0.38) * (pow(sun_amount, 24.0) * 0.22 + disc * 15.0) * (1.0 - scene.weather.y);
}

struct Fragment {
    @builtin(position) position: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) uv: vec2f,
    @location(3) color: vec3f,
}
@vertex fn vertex(@location(0) position: vec3f, @location(1) normal: vec3f,
                  @location(2) uv: vec2f, @location(3) color: vec3f) -> Fragment {
    let world = model.transform * vec4f(position,1.0);
    return Fragment(scene.view_proj * world, world.xyz,
                    (model.transform * vec4f(normal,0.0)).xyz,uv,color);
}
@fragment fn shade(p: Fragment, @builtin(front_facing) front: bool) -> @location(0) vec4f {
    let texel = textureSample(albedo, repeat_sampler, p.uv);
    let normal_map = textureSample(normals, repeat_sampler, p.uv).xyz * 2.0 - 1.0;
    let packed = textureSample(orm, repeat_sampler, p.uv).xyz;
    let px = dpdx(p.world);
    let py = dpdy(p.world);
    let tx = dpdx(p.uv);
    let ty = dpdy(p.uv);
    let base_normal = normalize(p.normal);
    let tu = px * ty.y - py * tx.y;
    let tv = py * tx.x - px * ty.x;
    let orientation = select(-1.0, 1.0, tx.x * ty.y >= tx.y * ty.x);
    let u = tu * inverseSqrt(max(dot(tu,tu),0.000001)) * orientation;
    let v = tv * inverseSqrt(max(dot(tv,tv),0.000001)) * orientation;
    var n = normalize(base_normal + (u * normal_map.x + v * normal_map.y) * model.maps.x * 0.55);
    var base = texel.rgb * model.tint.rgb * p.color;
    var rough = clamp(model.surface.x * mix(1.0,packed.g,model.maps.y),0.045,1.0);
    let metal = model.surface.y * mix(1.0,packed.b,model.maps.y);
    let eye_direction = normalize(scene.eye.xyz - p.world);
    if (model.maps.z > 0.5) {
        let t = scene.weather.x;
        let phase = p.uv / 0.18 + scene.weather.zw;
        let a = phase.x * 0.16 + phase.y * 0.11 + t * 1.55;
        let b = phase.x * -0.31 + phase.y * 0.33 + t * 1.98;
        n = normalize(vec3f(cos(a) * 0.11 + sin(b) * 0.06,1.0,sin(a) * 0.13 + cos(b) * 0.06));
        let fresnel = 0.025 + 0.975 * pow(1.0 - max(0.0,dot(n, eye_direction)), 5.0);
        base = mix(vec3f(0.006,0.13,0.155),sky(reflect(-eye_direction,n)),fresnel);
        rough = 0.13;
    }
    if (texel.a * model.tint.a < model.surface.w) { discard; }
    if (model.maps.w > 0.5) {
        let reach = length(p.world.xz / vec2f(2.4,3.1));
        let floor_light = smoothstep(0.24,1.25,reach) * exp(-reach*0.04);
        return vec4f(mix(vec3f(.019,.023,.030),vec3f(.12,.15,.19),floor_light),1.0);
    }
    let hemi = max(0.0,n.y);
    let ndl = max(0.0,dot(n,scene.sun.xyz));
    let sun_color = mix(vec3f(1.0,0.43,0.14),vec3f(1.0,0.92,0.76),smoothstep(0.02,0.65,scene.sun.y));
    let irradiance = sun_color * scene.sun.w * (1.0 - scene.weather.y * 0.83);
    let ambient = mix(vec3f(0.19,0.15,0.12),vec3f(0.29,0.45,0.67),hemi);
    let h = normalize(scene.sun.xyz + eye_direction);
    let ndh = max(0.0,dot(n,h));
    let exponent = max(2.0,2.0/(rough*rough)-2.0);
    let specular = pow(ndh,exponent) * (exponent + 2.0) * 0.10 * ndl;
    let fresnel = mix(vec3f(0.04),base,metal);
    let reflection = sky(reflect(-eye_direction,n)) * fresnel * (1.0 - rough) * 0.63;
    let coat = pow(ndh,96.0) * model.surface.z * ndl * 0.27;
    let softbox_reflection = pow(max(0.0,dot(reflect(-eye_direction,n),normalize(vec3f(-.3,.7,.42)))),10.0);
    let studio_fill = select(vec3f(0.0),base*1.5 + vec3f(.19,.23,.33)*softbox_reflection,scene.eye.w>1.5);
    let light = studio_fill + base * (ambient + irradiance * ndl * (1.0 - metal * 0.75)) +
        reflection + irradiance * (specular * fresnel + vec3f(coat));
    let distance = length(scene.eye.xyz - p.world);
    let fade = 1.0 - exp(-distance * mix(0.000055,0.00038,scene.weather.y));
    return vec4f(mix(light,sky(-eye_direction),fade * 0.94),1.0);
}

struct SkyVertex { @builtin(position) position: vec4f, @location(0) ndc: vec2f }
@vertex fn sky_vertex(@builtin(vertex_index) id: u32) -> SkyVertex {
    let p = array<vec2f,3>(vec2f(-1.0,-1.0),vec2f(3.0,-1.0),vec2f(-1.0,3.0))[id];
    return SkyVertex(vec4f(p,0.0,1.0),p);
}
@fragment fn sky_shade(p: SkyVertex) -> @location(0) vec4f {
    let world = scene.inv_view_proj * vec4f(p.ndc,0.99998,1.0);
    let ray = normalize(world.xyz / world.w - scene.eye.xyz);
    if (scene.eye.w>1.5) {
        return vec4f(mix(vec3f(.09,.12,.17),vec3f(.026,.041,.065),clamp(ray.y*2.4,0.0,1.0)),1.0);
    }
    let layer = ray.xz / max(ray.y + 0.13,0.14);
    let clouds = sin(layer.x * 1.4 + scene.weather.x * 0.009) *
        sin(layer.y * 2.1) + sin(layer.y * 3.9 + layer.x * 3.4) * 0.42 +
        sin(layer.x * 8.2 - layer.y * 7.4) * 0.21;
    let coverage = smoothstep(0.5 - scene.weather.y,0.95 - scene.weather.y,clouds)
        * smoothstep(0.02,0.20,ray.y) * 0.83;
    return vec4f(mix(sky(ray),mix(vec3f(.87,.91,1.0),vec3f(.43,.48,.53),scene.weather.y),coverage),1.0);
}
