override gamma_encode: bool = false;
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var linear_sampler: sampler;
@group(0) @binding(2) var<uniform> controls: vec4f;
@group(0) @binding(3) var cover: texture_2d<f32>;

struct Screen {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
}
@vertex fn vertex(@builtin(vertex_index) id: u32) -> Screen {
    let p = array<vec2f,3>(vec2f(-1.0,-1.0),vec2f(3.0,-1.0),vec2f(-1.0,3.0))[id];
    return Screen(vec4f(p,0.0,1.0),p*vec2f(0.5,-0.5)+0.5);
}
fn color(uv: vec2f) -> vec3f {
    let rgb = max(textureSampleLevel(hdr,linear_sampler,uv,0.0).rgb,vec3f(0.0))*1.08;
    return clamp(rgb*(2.51*rgb+0.03)/(rgb*(2.43*rgb+0.59)+0.14),vec3f(0.0),vec3f(1.0));
}
fn luma(rgb: vec3f) -> f32 {
    return dot(rgb,vec3f(0.2126,0.7152,0.0722));
}
@fragment fn fragment(p: Screen) -> @location(0) vec4f {
    let uv = p.uv;
    if (controls.y > 0.5) {
        let ratio = controls.z/1.5;
        let crop = vec2f(min(1.0,ratio),min(1.0,1.0/ratio)) * 0.956;
        let aim = vec2f(mix(0.66,0.5,crop.x),0.51) + vec2f(sin(controls.w*0.16)*0.012,cos(controls.w*0.13)*0.006);
        let photo = textureSampleLevel(cover,linear_sampler,(uv-0.5)*crop+aim,0.0).rgb;
        let srgb = select(12.92*photo,1.055*pow(photo,vec3f(1.0/2.4))-0.055,photo>vec3f(0.0031308));
        return vec4f(select(photo,srgb,gamma_encode),1.0);
    }
    let center = color(uv);
    var rgb = center;
    if (controls.x > 0.5) {
        let pixel = 1.0 / vec2f(textureDimensions(hdr));
        let nw = luma(color(uv + vec2f(-1.0,-1.0)*pixel));
        let ne = luma(color(uv + vec2f( 1.0,-1.0)*pixel));
        let sw = luma(color(uv + vec2f(-1.0, 1.0)*pixel));
        let se = luma(color(uv + vec2f( 1.0, 1.0)*pixel));
        let hi = max(luma(center),max(max(nw,ne),max(sw,se)));
        let lo = min(luma(center),min(min(nw,ne),min(sw,se)));
        if (hi-lo > max(0.048,hi*0.125)) {
            let gradient = vec2f(-((nw+ne)-(sw+se)),(nw+sw)-(ne+se));
            let divisor = min(abs(gradient.x),abs(gradient.y)) + max((nw+ne+sw+se)*0.03125,0.009);
            let direction = clamp(gradient/divisor,vec2f(-6.0),vec2f(6.0))*pixel;
            let a = (color(uv-direction/6.0)+color(uv+direction/6.0))*0.5;
            let b = 0.5*a+0.25*(color(uv-direction*0.5)+color(uv+direction*0.5));
            rgb = select(b,a,luma(b)<lo || luma(b)>hi);
        }
    }
    let vignette = 1.0 - smoothstep(0.18,0.61,dot(uv-0.5,uv-0.5))*0.20;
    let graded = clamp(mix(vec3f(luma(rgb)),rgb,1.12)*vignette,vec3f(0.0),vec3f(1.0));
    let srgb = select(12.92*graded,1.055*pow(graded,vec3f(1.0/2.4))-0.055,graded>vec3f(0.0031308));
    return vec4f(select(graded,srgb,gamma_encode),1.0);
}
