// Preserve the model's paint, upholstery textures and lamp lenses. Single-layer glazing
// avoids dark double-sided windscreens and keeps the road visible from the driver's seat.
const finished = new WeakSet();
const paneName = /^(glass(?:\d+|f|black)?|windshield|windscreen|window(?:s|glass)?|sideglass|frontglass|fakeglass|doorglass|doorwindow)$/;

export function finishVehicleMaterial(material) {
  if (!material?.isMeshStandardMaterial) return false;
  const name = material.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const window = paneName.test(name);
  if (finished.has(material)) return window;
  finished.add(material);
  if (window) {
    material.transparent = true;
    material.depthWrite = false;
    material.forceSinglePass = true;
    material.userData.vehicleGlazing = true;
    material.opacity = Math.min(.32, material.opacity);
    material.roughness = .085;
    material.metalness = .13;
    material.envMapIntensity = 1.25;
    const previous = material.onBeforeCompile;
    const cacheKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => cacheKey + '-glazing';
    material.onBeforeCompile = function(shader, renderer) {
      previous.call(this, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
        'float edgeReflection=pow(1.-clamp(abs(dot(normalize(vViewPosition),normal)),0.,1.),4.);\n' +
        'diffuseColor.a+=edgeReflection*(1.-diffuseColor.a)*.58;\n#include <opaque_fragment>');
    };
  } else if (/^(chrome|alumin|steel|alloy|bolt|metal1)/.test(name)) {
    material.metalness = Math.max(.72, material.metalness);
    material.roughness = /chrome/.test(name) ? .19 : .32;
  } else if (/^(tyre|tread|sidewall|rubber|carpet|infab|seat)/.test(name)) {
    material.metalness = 0;
    material.roughness = /tyre|tread/.test(name) ? .86 : .76;
  }
  return window;
}
