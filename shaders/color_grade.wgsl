override gamma_encode: bool = false;
@group(0) @binding(0) var hdr: texture_2d<f32>;

@vertex fn vertex(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
    let p = array<vec2f,3>(vec2f(-1.0,-1.0),vec2f(3.0,-1.0),vec2f(-1.0,3.0))[id];
    return vec4f(p,0.0,1.0);
}
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
    let source = max(textureLoad(hdr,vec2i(p.xy),0).rgb,vec3f(0.0)) * 1.2;
    let mapped = clamp(source * (2.51 * source + 0.03) /
        (source * (2.43 * source + 0.59) + 0.14),vec3f(0.0),vec3f(1.0));
    let luma = dot(mapped,vec3f(0.2126,0.7152,0.0722));
    let graded = clamp(mix(vec3f(luma),mapped,1.15),vec3f(0.0),vec3f(1.0));
    let srgb = select(12.92 * graded, 1.055 * pow(graded,vec3f(1.0/2.4)) - 0.055, graded > vec3f(0.0031308));
    return vec4f(select(graded,srgb,gamma_encode),1.0);
}
