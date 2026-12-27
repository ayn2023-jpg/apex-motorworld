import * as T from './vendor/three.module.js';

// A highlight roll-off in linear light. The Three pipeline applies the output
// transfer function afterwards. No depth readback or second scene pass.
export function hudsonLight(renderer){
  const chunk=T.ShaderChunk.tonemapping_pars_fragment;
  if(!chunk.includes('hudsonLuma')){
    T.ShaderChunk.tonemapping_pars_fragment=chunk.replace('vec3 CustomToneMapping( vec3 color ) { return color; }',`
    // Trilinear interpolation of the eight linear RGB corners of a 2x2x2
    // palette. Keeping the cube in code saves a lookup per shaded pixel.
    vec3 hudsonGrade(vec3 v){
      vec3 k=mix(vec3(.001,.002,.004),vec3(1.,.012,.009),v.r);
      vec3 g=mix(vec3(.014,.987,.025),vec3(1.,.98,.035),v.r);
      vec3 b=mix(vec3(.006,.014,1.),vec3(1.,.024,.955),v.r);
      vec3 w=mix(vec3(.008,1.,.998),vec3(1.),v.r);
      return mix(mix(k,g,v.g),mix(b,w,v.g),v.b);
    }
    vec3 CustomToneMapping(vec3 color){
      vec3 c = ACESFilmicToneMapping(max(color,vec3(0.)));
      float hudsonLuma = dot(c,vec3(.2126,.7152,.0722));
      vec3 split = mix(vec3(.93,.997,1.06),vec3(1.055,1.014,.955),smoothstep(.045,.69,hudsonLuma));
      float chroma = max(max(c.r,c.g),c.b)-min(min(c.r,c.g),c.b);
      c=mix(vec3(hudsonLuma),c,1.+.16*(1.-smoothstep(.06,.48,chroma)));
      return hudsonGrade(clamp(c*mix(split,vec3(1.),smoothstep(.68,1.,hudsonLuma)),0.,1.));
    }`);
  }
  renderer.toneMapping=T.CustomToneMapping;
  renderer.toneMappingExposure=1.19;
}
