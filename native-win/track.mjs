import {buildCourse} from '../dist/course.js';
import {qualityLevels} from '../dist/data.js';
import {Scene} from '../dist/vendor/three.module.js';
import {landscape,makeTerrain,makeRoad,makeScenery} from '../build/native-landscape.mjs';

// Only the CPU geometry constructors run here. Babylon owns every draw call.
export function generate(track){
 const course=buildCourse(track), map=new Scene(),style=landscape[track.id];
 const quality=qualityLevels.high, textures={soil:null,rock:null,rockHeight:null,asphalt:null,asphaltNormal:null,asphaltRough:null};
 map.add(makeTerrain(course,style,quality,textures));
 const road=makeRoad(map,course,style,textures);
 makeScenery(map,course,style,quality,textures);
 return {map,course,road};
}
