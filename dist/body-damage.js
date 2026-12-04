import * as THREE from './vendor/three.module.js';

const dents = `
  uniform vec4 crashForce;
  uniform vec2 crashPoints[4];
  uniform vec2 crashSize;
  uniform mat4 crashFrame;
  varying vec3 vCrashPosition;

  float dentProfile(vec3 p, int panel) {
    bool cap = panel < 2;
    float direction = panel == 0 || panel == 2 ? 1. : -1.;
    vec2 planar = vec2(p.x / crashSize.x, p.z / crashSize.y);
    float surface = (cap ? planar.y : planar.x) * direction;
    vec2 contact = crashPoints[panel];
    float spread = cap ? (planar.x - contact.x) * 1.4 : (planar.y - contact.y) * 2.6;
    float shoulder = smoothstep(cap ? .68 : .76, 1.02, surface);
    float belt = smoothstep(.12, .30, p.y) * (1. - smoothstep(.75, 1.22, p.y));
    return crashForce[panel] * shoulder * belt * exp(-spread * spread * 2.7);
  }
`;

export function makeBodyDamage(body, size) {
  const strength = {value: new THREE.Vector4()};
  const points = {value: new Float32Array([0, 1, 0, -1, 1, 0, -1, 0])};
  const dimensions = {value: new THREE.Vector2(size.width * .5, size.length * .5)};
  const frame = {value: new THREE.Matrix4()};
  const active = new Set();

  function add(material) {
    if (!material?.isMeshStandardMaterial || active.has(material)) return;
    active.add(material);
    const previous = material.onBeforeCompile;
    const programKey = material.customProgramCacheKey();
    material.onBeforeCompile = function(shader, renderer) {
      previous.call(this, shader, renderer);
      Object.assign(shader.uniforms, {crashForce: strength, crashPoints: points, crashSize: dimensions, crashFrame: frame});
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\n'+dents)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vCrashPosition = vec3(0.);
          if (dot(crashForce,vec4(1.)) > .001) {
            mat4 space = crashFrame * modelMatrix;
            vec3 p = (space * vec4(position,1.)).xyz;
            vCrashPosition = p;
            float front = dentProfile(p,0), rear = dentProfile(p,1);
            float left = dentProfile(p,2), right = dentProfile(p,3);
            float crease = sin(p.x * 15. + p.y * 8.) * sin(p.z * 9. - p.y * 15.);
            vec3 bend = vec3((right-left)*.157, 0., (rear-front)*.214);
            bend *= .82 + .18*crease;
            bend.y = sin(p.x*9. + p.z*5.) * min(.042,(front+rear+left+right)*.052);
            if (dot(bend,bend) > 0.) transformed += inverse(mat3(space)) * bend;
          }
        `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n'+dents)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          float crashDent = 0.;
          if(dot(crashForce,vec4(1.)) > .001){
            vec3 p = vCrashPosition;
            crashDent = min(1.,dentProfile(p,0)+dentProfile(p,1)+dentProfile(p,2)+dentProfile(p,3));
            float bands = sin(p.y*72. + p.x*12. - p.z*9. + sin(p.z*17. + p.x*11.)*.76);
            float fold = crashDent*.0045*bands*(.50 + .50*bands);
            vec3 sx=dFdx(-vViewPosition), sy=dFdy(-vViewPosition);
            vec3 rx=cross(sy,normal), ry=cross(normal,sx);
            float determinant=dot(sx,rx);
            vec3 slope=sign(determinant)*(dFdx(fold)*rx+dFdy(fold)*ry);
            normal=normalize(max(abs(determinant),.00000001)*normal-slope);
          }
        `)
        .replace('#include <opaque_fragment>', `outgoingLight *= 1.-crashDent*.19;
          #include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => programKey + ':body-damage-v1';
    material.needsUpdate = true;
  }

  function apply(state) {
    if (!state.panels) return;
    strength.value.set(...state.panels);
    if (!state.panels.some(value => value > .001)) return;
    if (state.damagePoints) points.value.set(state.damagePoints);
    body.updateWorldMatrix(true, false);
    frame.value.copy(body.matrixWorld).invert();
  }

  return {add,apply};
}
